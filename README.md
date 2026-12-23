# DMS 驾驶安全中心

包含实时监控、风险分析、驾驶员管理、个人校准、驾驶报告和安全助手。

需要 Node.js，在项目目录的 PowerShell 运行

    $env:PORT=14711
    node server.mjs

打开 http://localhost:14711/dms-fusion/ 并允许摄像头访问。
原设计位于 /dms/ 和 /dms-next/。模型已包含，无需安装 npm 依赖。

个人档案、校准值及驾驶报告保存于本机浏览器，不包含在源码中。
DMS 后端与大模型接口需另行配置。本机检测采用启发式判断，需实车验证。
