#!/usr/bin/env node
// 2026-12-20：把官方 frp release 原样打成按平台拆分的 npm 包，供 DSH 手机版插件当可选依赖。
// 只做打包与发布，不修改二进制；压缩包与二进制各按一份钉死的 sha256 校验。
'use strict';

/**
 *   node publish.mjs             # 只打目录到 build/，不发布（默认）
 *   node publish.mjs --publish   # 打完逐个 npm publish
 *
 * 发布需要本机已登录 npm；六个包合计约 85MB，慢网络下要等一会。
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const OUT = join(ROOT, 'build');
const CACHE = join(OUT, '.cache');
const PUBLISH = process.argv.includes('--publish');

const FRP_VERSION = '0.72.0';

/** npm Trust & Safety 用来判断双用途内容：这是官方 frp 二进制，用途是用户自己的私有机隧道。 */
const DISCLOSURE = `DISCLOSURE

This package contains the unmodified official frp (Fast Reverse Proxy) binary
released by the open-source project at https://github.com/fatedier/frp,
version ${FRP_VERSION}, Apache-2.0.

frp is a general-purpose reverse-proxy / tunneling tool. The binaries in this
package have two intended legitimate uses:

1. frpc runs on a user's own computer and connects outbound to a server the
   user controls, exposing a local development service to that server.
2. frps (included only in the linux-x64 package) runs on a server the user
   controls and accepts those outbound connections.

Intended use in DSH Mobile: the user buys and controls their own Alibaba Cloud
ECS instance, and runs a private frp tunnel so their phone can reach their own
computer. The tunnel is authenticated with a random 48-hex-character token
generated locally and stored only on the user's machines. There is no default
or shared credential, no additional remote-execution interface beyond frp's
documented protocol, and no hidden behavior.

The package does not modify the binary. Each archive and each executable is
verified against pinned SHA-256 values from the official release. No code is
added, no obfuscation, and no files beyond the binary, LICENSE, NOTICE and this
DISCLOSURE are shipped.

The binaries are commonly misdetected by antivirus engines as HackTool/PUA
because frp is a dual-use networking tool.
`;
const RELEASE = `https://github.com/fatedier/frp/releases/download/v${FRP_VERSION}`;
// 国内常连不上 GitHub，按顺序回退；只换传输路径，字节仍按下面的 sha256 校验。
const MIRRORS = [
  'https://gh-proxy.com/',
  'https://ghproxy.net/',
  'https://gh-proxy.org/',
];

/** 压缩包名、压缩格式、包内可执行名、压缩包 sha256、可执行文件 sha256。 */
const ASSETS = {
  'darwin-x64': {
    file: `frp_${FRP_VERSION}_darwin_amd64.tar.gz`, archive: 'tar.gz', bin: 'frpc',
    sha256: '60439dc6bf794c4182a1a4cac147d642f839d55201607208979eb23aecd09be9',
    binSha256: '64b7422a5a497191aa96b509eae3c6acedfd24ba163aebea25ddce444f2ea5f4',
  },
  'darwin-arm64': {
    file: `frp_${FRP_VERSION}_darwin_arm64.tar.gz`, archive: 'tar.gz', bin: 'frpc',
    sha256: '6e8576c5b6b9914a86850f6ff4fb81c5a09e706f91f70f64d5f398558bdc9db8',
    binSha256: '92f72de7473ca7918f9381e4e467495f4047413f706ee4756582a90706563980',
  },
  'linux-x64': {
    file: `frp_${FRP_VERSION}_linux_amd64.tar.gz`, archive: 'tar.gz', bin: 'frpc',
    sha256: 'daf719b32ca2778770bb92955e231a07414d754378b9af328aa2642862479804',
    binSha256: '522352244a4872beaa0ad6fa136c8cc8d2e993e72bcf49f9c8a1d9683770d80e',
    // 服务器侧用的 frps 取自同一份压缩包。
    frpsSha256: '4ad311e0630cf12945041143b926f515458836e896ff93c253d43c98cf304b89',
  },
  'linux-arm64': {
    file: `frp_${FRP_VERSION}_linux_arm64.tar.gz`, archive: 'tar.gz', bin: 'frpc',
    sha256: '02180b857480302fd934e9ddbd50fe2f73229f99062f88756abc6de9df5e95cf',
    binSha256: 'b92f35651f25c45a414542d72150474688b6320af03192febcb418e0b4cf2644',
  },
  'win32-x64': {
    file: `frp_${FRP_VERSION}_windows_amd64.zip`, archive: 'zip', bin: 'frpc.exe',
    sha256: '5197c1b69564089cdc229fc1260a0e25db1e722b1b7db45fe1542c3c43edf9ae',
    binSha256: 'b8580b916ecb2e27ecc348bc67bc8b93b0e65266f85fd5d703e2f2f69862b089',
  },
  'win32-arm64': {
    file: `frp_${FRP_VERSION}_windows_arm64.zip`, archive: 'zip', bin: 'frpc.exe',
    sha256: 'e4b83b66c4045971dd9a47cdef16dd02af471aaa6667dd303e63b1a669162927',
    binSha256: '454e74f2d351272d14b7fe002f4771f21f702d178ce3b252bd6b17b93868c656',
  },
};

const hex = (buffer) => createHash('sha256').update(buffer).digest('hex');

async function fetchBytes(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10 * 60_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function archiveOf(asset) {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, asset.file);
  if (existsSync(file)) {
    if (hex(readFileSync(file)) === asset.sha256) return file;
    rmSync(file, { force: true });
  }
  const urls = [`${RELEASE}/${asset.file}`, ...MIRRORS.map((mirror) => `${mirror}${RELEASE}/${asset.file}`)];
  let last;
  for (const url of urls) {
    try {
      const bytes = await fetchBytes(url);
      if (hex(bytes) !== asset.sha256) throw new Error('压缩包 sha256 不符');
      writeFileSync(file, bytes);
      return file;
    } catch (error) { last = error; }
  }
  throw new Error(`下载 ${asset.file} 失败：${last?.message || last}`);
}

function unpack(archive, asset, dir) {
  mkdirSync(dir, { recursive: true });
  if (asset.archive === 'zip') execFileSync('unzip', ['-o', '-q', archive, '-d', dir]);
  else execFileSync('tar', ['-xzf', archive, '-C', dir]);
}

function find(dir, name) {
  const pending = [dir];
  while (pending.length) {
    const current = pending.shift();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (entry.name === name) return full;
    }
  }
  return '';
}

function packageJson(id) {
  const [os, cpu] = id.split('-');
  return {
    name: `dsh-mobile-frpc-${id}`,
    version: FRP_VERSION,
    description: `frp ${FRP_VERSION} binaries for ${id} (${id === 'linux-x64' ? 'frpc + frps' : 'frpc'})`,
    license: 'Apache-2.0',
    os: [os],
    cpu: [cpu],
    // npm 双用途政策（2026-07 起）：声明后会按双用途内容额外扫描，仍须 Trust & Safety 审核。
    contentPolicy: { class: 'dual-use' },
    files: ['frpc', 'frpc.exe', 'frps', 'LICENSE', 'NOTICE.md', 'DISCLOSURE'],
    repository: { type: 'git', url: 'git+https://github.com/WNLUO/dsh-mobile-frp.git' },
    publishConfig: { access: 'public' },
  };
}

async function build(id, asset) {
  const dir = join(OUT, id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const archive = await archiveOf(asset);
  const temp = join(OUT, `.unpack-${id}`);
  rmSync(temp, { recursive: true, force: true });
  unpack(archive, asset, temp);
  try {
    const binary = find(temp, asset.bin);
    if (!binary) throw new Error(`压缩包里没找到 ${asset.bin}`);
    const bytes = readFileSync(binary);
    if (hex(bytes) !== asset.binSha256) throw new Error(`${asset.bin} 的 sha256 不符`);
    writeFileSync(join(dir, asset.bin), bytes, { mode: 0o755 });

    const license = find(temp, 'LICENSE');
    if (license) writeFileSync(join(dir, 'LICENSE'), readFileSync(license));

    if (asset.frpsSha256) {
      const frps = find(temp, 'frps');
      if (!frps) throw new Error('压缩包里没找到 frps');
      const frpsBytes = readFileSync(frps);
      if (hex(frpsBytes) !== asset.frpsSha256) throw new Error('frps 的 sha256 不符');
      writeFileSync(join(dir, 'frps'), frpsBytes, { mode: 0o755 });
    }

    writeFileSync(join(dir, 'DISCLOSURE'), DISCLOSURE);
    writeFileSync(join(dir, 'NOTICE.md'), [
      `frp ${FRP_VERSION}（https://github.com/fatedier/frp），Apache-2.0。`,
      '本包只做原样打包，未修改二进制；压缩包与可执行文件都按仓库里钉死的 sha256 校验。',
      '',
    ].join('\n'));
    writeFileSync(join(dir, 'package.json'), `${JSON.stringify(packageJson(id), null, 2)}\n`);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  return { id, dir };
}

const built = [];
for (const [id, asset] of Object.entries(ASSETS)) {
  const result = await build(id, asset);
  built.push(result);
  console.log(`已打 ${id}`);
}

if (PUBLISH) {
  for (const { dir } of built) {
    console.log(`发布 ${basename(dir)}`);
    execFileSync('npm', ['publish', '--access', 'public'], { cwd: dir, stdio: 'inherit' });
  }
} else {
  console.log('\n只打了 build/ 下的目录。确认无误后加 --publish 发布。');
}
