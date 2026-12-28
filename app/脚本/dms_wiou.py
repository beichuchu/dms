# -*- coding: utf-8 -*-
"""WIoU v3 边界框回归损失（Tong et al., 2023），用于替换 Ultralytics 默认的 CIoU。

公式（每个前景样本）：
    L_IoU      = 1 - IoU
    R_WIoU     = exp( rho^2 / (W_g^2 + H_g^2) )        # 距离注意力，rho 为两框中心距
    beta       = L_IoU.detach() / mean(L_IoU)          # 离群度，>1 表示比平均差
    r          = beta / (delta * alpha ** (beta - delta))
    L_WIoU_v3  = r * R_WIoU * L_IoU

设计要点：
- v3 用非单调聚焦系数 r：离群样本（标注粗糙、遮挡严重）的梯度被压下去，
  但当 beta 过大时 r 反而回升，避免网络彻底放弃难样本。
- R_WIoU 取 detach，只作为权重不参与求导（论文 v3 的做法），训练更稳。
- mean(L_IoU) 用指数滑动平均，跨 batch 维护。
"""
import math

import torch
import torch.nn as nn

from ultralytics.utils.loss import BboxLoss, bbox_iou

DEBUG = False
LAST = {}


class WIoUv3BboxLoss(BboxLoss):
    """替换 CIoU 为 WIoU v3，DFL 部分完全沿用上层实现。"""

    delta = 1.9
    alpha = 1.7
    momentum = 0.95          # L_IoU 滑动平均的动量
    _iou_mean = None         # 全局滑动平均，懒初始化

    def __init__(self, reg_max: int = 16):
        super().__init__(reg_max)

    @torch.no_grad()
    def _update_mean(self, loss_iou: torch.Tensor) -> torch.Tensor:
        batch_mean = loss_iou.mean()
        if not torch.isfinite(batch_mean):
            # 空 batch（整批全负样本）时 mean([]) = nan，直接跳过，别污染滑动平均
            if WIoUv3BboxLoss._iou_mean is None:
                WIoUv3BboxLoss._iou_mean = torch.tensor(0.5, device=batch_mean.device)
            return WIoUv3BboxLoss._iou_mean.clamp(min=1e-3)
        if WIoUv3BboxLoss._iou_mean is None:
            WIoUv3BboxLoss._iou_mean = batch_mean.clone()
        else:
            m = WIoUv3BboxLoss.momentum
            WIoUv3BboxLoss._iou_mean = m * WIoUv3BboxLoss._iou_mean + (1 - m) * batch_mean
        return WIoUv3BboxLoss._iou_mean.clamp(min=1e-3)

    def forward(self, pred_dist, pred_bboxes, anchor_points, target_bboxes,
                target_scores, target_scores_sum, fg_mask, imgsz, stride):
        # DFL / L1 部分完全交给父类，只用它的第二项返回值
        _, loss_dfl = super().forward(
            pred_dist, pred_bboxes, anchor_points, target_bboxes,
            target_scores, target_scores_sum, fg_mask, imgsz, stride)

        idx = fg_mask.nonzero(as_tuple=True)
        if idx[0].numel() == 0:      # 整批没有前景点：IoU 项为 0，不要制造 nan
            return torch.zeros((), device=pred_bboxes.device, dtype=torch.float32), loss_dfl

        weight = target_scores[idx].sum(-1, keepdim=True).float()
        pb = pred_bboxes[idx].float()      # xyxy
        tb = target_bboxes[idx].float()    # xyxy

        iou = bbox_iou(pb, tb, xywh=False, CIoU=False).clamp(0.0, 1.0)
        loss_iou = (1.0 - iou).nan_to_num(nan=0.0, posinf=1.0, neginf=0.0)

        # 中心距 rho^2 与最小外接框对角线 c^2
        # 注意：必须用切片保持 (N,1) 维度，否则会退化成 (N,) 并与 weight 广播成 (N,N)
        rho2 = ((pb[:, 0:1] + pb[:, 2:3] - tb[:, 0:1] - tb[:, 2:3]) ** 2 +
                (pb[:, 1:2] + pb[:, 3:4] - tb[:, 1:2] - tb[:, 3:4]) ** 2) / 4.0
        wg = (torch.max(pb[:, 2:3], tb[:, 2:3]) - torch.min(pb[:, 0:1], tb[:, 0:1])).clamp(min=1e-7)
        hg = (torch.max(pb[:, 3:4], tb[:, 3:4]) - torch.min(pb[:, 1:2], tb[:, 1:2])).clamp(min=1e-7)
        r_wious = torch.exp(rho2 / (wg ** 2 + hg ** 2 + 1e-7)).detach()
        r_wious = r_wious.nan_to_num(nan=1.0, posinf=10.0).clamp(0.0, 10.0)

        # 非单调聚焦系数（系数部分全部在 fp32 下算，避免 AMP 下 pow 溢出）
        mean_iou = self._update_mean(loss_iou).clamp(min=1e-3)
        beta = (loss_iou.detach() / mean_iou).clamp(0.0, 10.0)
        r = beta / (self.delta * torch.pow(
            torch.tensor(self.alpha, device=beta.device, dtype=beta.dtype), beta - self.delta))
        r = r.nan_to_num(nan=0.0, posinf=10.0).clamp(0.0, 10.0)

        prod_dbg = r * r_wious * loss_iou * weight
        rw_dbg = r_wious
        loss = prod_dbg.sum() / target_scores_sum
        if DEBUG:
            LAST.clear()
            LAST.update(n=float(idx[0].numel()), gs=float(target_scores_sum),
                        li=float(loss_iou.mean()), w_mean=float(weight.mean()),
                        w_max=float(weight.max()), b_mean=float(beta.mean()),
                        b_max=float(beta.max()), r_mean=float(r.mean()),
                        rw_mean=float(r_wious.mean()), rw_max=float(r_wious.max()),
                        loss=float(loss),
                        shp=(tuple(loss_iou.shape), tuple(weight.shape),
                             tuple(r.shape), tuple(rw_dbg.shape), tuple(prod_dbg.shape)))
        return torch.nan_to_num(loss, nan=0.0, posinf=0.0, neginf=0.0), loss_dfl


def install():
    """把 ultralytics 的 BboxLoss 全局替换掉（必须在建模型之前调用）。"""
    import ultralytics.utils.loss as uloss
    uloss.BboxLoss = WIoUv3BboxLoss
    return uloss.BboxLoss


# --------------------------------------------------------------------------
# 自检：同一组框，比较 CIoU 与 WIoU 对“小目标偏移”的惩罚是否更温和
# --------------------------------------------------------------------------
if __name__ == "__main__":
    torch.manual_seed(0)

    # 大目标 300x200，小目标 45x45，各偏移 +2px
    def shift(box, dx):
        return box + torch.tensor([dx, 0, dx, 0], dtype=torch.float32)

    cases = {
        "大目标 300x200 偏 2px": (torch.tensor([[100., 100., 400., 300.]]),
                                 torch.tensor([[102., 100., 402., 300.]])),
        "小目标 45x45   偏 2px": (torch.tensor([[100., 100., 145., 145.]]),
                                torch.tensor([[102., 100., 147., 145.]])),
        "完全重合": (torch.tensor([[100., 100., 200., 200.]]),) * 2,
    }
    for name, (p, t) in cases.items():
        iou = bbox_iou(p, t, xywh=False, CIoU=False).item()
        rho2 = ((p[0, 0] + p[0, 2] - t[0, 0] - t[0, 2]) ** 2 +
                (p[0, 1] + p[0, 3] - t[0, 1] - t[0, 3]) ** 2) / 4
        wg = max(p[0, 2], t[0, 2]) - min(p[0, 0], t[0, 0])
        hg = max(p[0, 3], t[0, 3]) - min(p[0, 1], t[0, 1])
        import math as _m
        r = _m.exp(float(rho2) / (float(wg) ** 2 + float(hg) ** 2 + 1e-7))
        print(f"{name}: IoU={iou:.4f}  L_CIoU={1-iou:.4f}  R={r:.4f}  1-IoU*R={(1-iou*r):.4f}")

    # 反向传播可用性
    pb = torch.tensor([[100., 100., 145., 145.]], requires_grad=True)
    tb = torch.tensor([[102., 100., 147., 145.]])
    loss = (1 - bbox_iou(pb, tb, xywh=False, CIoU=False)) * 1.0
    loss.sum().backward()
    print("grad ok:", pb.grad is not None and torch.isfinite(pb.grad).all().item())


