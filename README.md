# dsh-mobile-frp

DSH 手机版「一键搭建网络」用到的 [frp](https://github.com/fatedier/frp) 二进制的 npm 平台包。
只做原样打包：二进制来自官方 GitHub release，按下面钉死的 sha256 复核，不做任何修改。

## 包

| 包名 | 平台 | 内容 |
| --- | --- | --- |
| `dsh-mobile-frpc-darwin-x64` | macOS Intel | `frpc` |
| `dsh-mobile-frpc-darwin-arm64` | macOS Apple Silicon | `frpc` |
| `dsh-mobile-frpc-linux-x64` | Linux x86_64 | `frpc`、`frps` |
| `dsh-mobile-frpc-linux-arm64` | Linux ARM64 | `frpc` |
| `dsh-mobile-frpc-win32-x64` | Windows x64 | `frpc.exe` |
| `dsh-mobile-frpc-win32-arm64` | Windows ARM64 | `frpc.exe` |

插件把六个包都声明成 `optionalDependencies`，npm 按 `os` / `cpu` 只装当前平台那一份；
`linux-x64` 那份同时给「一键搭建」的服务器侧安装 frps。

## 发版

版本号 = frp 版本（当前 `0.72.0`）。换 frp 版本时：

1. 改 `publish.mjs` 顶部 `FRP_VERSION` 与 `ASSETS` 里的文件名、压缩包 sha256、二进制 sha256。
   两个 sha256 都要和上游一致；官方 release 页每个包都有校验值，二进制哈希解出来自己算一次。
2. 本地预演：`node publish.mjs`（只打目录到 `build/`，不发布，打印会发哪些包）。
3. 发布：`npm login` 之后跑 `node publish.mjs --publish`。六个包会依次发到 npm。
4. 回 DSH 手机版插件仓把 `optionalDependencies` 指向这批版本（插件里有 `--wire` 脚本）。

不需要 CI：frp 一年也换不了几次版本，手动跑一次就够。真要自动化，把 `NPM_TOKEN` 加进仓库
secret，再挂一个手动触发的 workflow 即可。

## 许可

frp 是 Apache-2.0；每个平台包里都带一份上游 LICENSE 与 NOTICE。本仓库的打包脚本同样按
Apache-2.0 提供。

## 校验

`publish.mjs` 两道校验，任一不符就停下、不发布：

- 下载到的压缩包 sha256 与 `ASSETS` 一致；
- 解出的二进制 sha256 与 `ASSETS` 一致。

包内的 `package.json` 声明 `os` / `cpu`，避免在错误平台被装上。
