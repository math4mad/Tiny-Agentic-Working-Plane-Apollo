/**
 * 生成 THIRD_PARTY_NOTICES.md（生产依赖的第三方版权与许可证声明）。
 *
 * 用法：node scripts/generate-third-party-notices.mjs
 * 数据源：`pnpm licenses list --long --json --prod`（当前已安装的生产依赖传递闭包）
 * 输出：仓库根目录 THIRD_PARTY_NOTICES.md（按许可证分组列出包，并附去重后的完整许可证文本）。
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outputPath = join(root, 'THIRD_PARTY_NOTICES.md')

/** @returns {Record<string, Array<{ name: string; versions: string[]; paths: string[]; license?: string; homepage?: string; description?: string }>>} */
function loadLicenses() {
  const raw = execFileSync('pnpm', ['licenses', 'list', '--long', '--json', '--prod'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return JSON.parse(raw)
}

function readJson(path, fallback = null) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return fallback
  }
}

function normalizeText(text) {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function authorText(pkg) {
  const author = pkg.author
  if (typeof author === 'string') return author.trim()
  if (author && typeof author === 'object') {
    return [author.name, author.email].filter(Boolean).join(' ')
  }
  const contributors = Array.isArray(pkg.contributors) ? pkg.contributors : []
  const names = contributors
    .map((item) => (typeof item === 'string' ? item : item?.name))
    .filter(Boolean)
  return names.slice(0, 3).join(', ')
}

const LICENSE_FILE = /^(LICENSE|LICENCE|COPYING|NOTICE)/i

function readLicenseFiles(pkgDir) {
  let names = []
  try {
    names = readdirSync(pkgDir).filter((name) => LICENSE_FILE.test(name) && statSync(join(pkgDir, name)).isFile())
  } catch {
    return null
  }
  if (names.length === 0) return null
  const parts = names.sort().map((name) => {
    try {
      return normalizeText(readFileSync(join(pkgDir, name), 'utf8'))
    } catch {
      return ''
    }
  })
  const text = normalizeText(parts.filter(Boolean).join('\n\n'))
  return text.length > 0 ? text : null
}

function extractCopyrightLines(text, pkg) {
  const lines = new Set()
  for (const line of text.split('\n')) {
    const trimmed = line.replace(/^[\s#*>-]+/, '').trim()
    if (/^(copyright\b|©|\(c\))/i.test(trimmed) && trimmed.length <= 300) {
      lines.add(trimmed)
    }
    if (lines.size >= 4) break
  }
  const author = authorText(pkg)
  if (lines.size === 0 && author.length > 0) lines.add(`Copyright ${author}`)
  return [...lines]
}

const fallbackTexts = {
  MIT: (author) =>
    `MIT License\n\nCopyright (c) ${author || 'the package authors'}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.`,
  ISC: (author) =>
    `ISC License\n\nCopyright (c) ${author || 'the package authors'}\n\nPermission to use, copy, modify, and/or distribute this software for any\npurpose with or without fee is hereby granted, provided that the above\ncopyright notice and this permission notice appear in all copies.\n\nTHE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH\nREGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY\nAND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,\nINDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM\nLOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR\nOTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR\nPERFORMANCE OF THIS SOFTWARE.`,
  'BSD-2-Clause': (author) =>
    `BSD 2-Clause License\n\nCopyright (c) ${author || 'the package authors'}\n\nRedistribution and use in source and binary forms, with or without\nmodification, are permitted provided that the following conditions are met:\n\n1. Redistributions of source code must retain the above copyright notice, this\n   list of conditions and the following disclaimer.\n\n2. Redistributions in binary form must reproduce the above copyright notice,\n   this list of conditions and the following disclaimer in the documentation\n   and/or other materials provided with the distribution.\n\nTHIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"\nAND ANY EXPRESS OR IMPLIED WARRANTIES ARE DISCLAIMED.`,
  'BSD-3-Clause': (author) =>
    `BSD 3-Clause License\n\nCopyright (c) ${author || 'the package authors'}\n\nRedistribution and use in source and binary forms, with or without\nmodification, are permitted provided that the following conditions are met:\n\n1. Redistributions of source code must retain the above copyright notice, this\n   list of conditions and the following disclaimer.\n\n2. Redistributions in binary form must reproduce the above copyright notice,\n   this list of conditions and the following disclaimer in the documentation\n   and/or other materials provided with the distribution.\n\n3. Neither the name of the copyright holder nor the names of its contributors\n   may be used to endorse or promote products derived from this software\n   without specific prior written permission.\n\nTHIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"\nAND ANY EXPRESS OR IMPLIED WARRANTIES ARE DISCLAIMED.`,
  '0BSD': (author) =>
    `BSD Zero Clause License (0BSD)\n\nCopyright (c) ${author || 'the package authors'}\n\nPermission to use, copy, modify, and/or distribute this software for any\npurpose with or without fee is hereby granted.\n\nTHE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH\nREGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY\nAND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,\nINDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM\nLOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR\nOTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR\nPERFORMANCE OF THIS SOFTWARE.`,
  Unlicense: () =>
    `This is free and unencumbered software released into the public domain.\n\nAnyone is free to copy, modify, publish, use, compile, sell, or distribute this\nsoftware, either in source code form or as a compiled binary, for any purpose,\ncommercial or non-commercial, and by any means.\n\nFor more information, please refer to <https://unlicense.org/>.`,
}

function main() {
  const byLicense = loadLicenses()
  const packages = new Map()
  for (const [declaredLicense, items] of Object.entries(byLicense)) {
    for (const item of items) {
      for (const pkgPath of item.paths ?? []) {
        const pkgJson = readJson(join(pkgPath, 'package.json'), {})
        const name = pkgJson.name ?? item.name
        const version = pkgJson.version ?? item.versions?.[item.versions.length - 1] ?? 'unknown'
        const key = `${name}@${version}`
        const existing = packages.get(key)
        const licenseFiles = readLicenseFiles(pkgPath)
        const licenseText = licenseFiles ?? existing?.licenseText ?? null
        if (existing === undefined) {
          packages.set(key, {
            name,
            version,
            license: pkgJson.license ?? item.license ?? declaredLicense,
            declaredLicense,
            homepage: item.homepage ?? pkgJson.homepage ?? null,
            author: authorText(pkgJson),
            licenseText,
            copyrights: licenseText ? extractCopyrightLines(licenseText, pkgJson) : extractCopyrightLines('', pkgJson),
            pkgJson,
          })
        } else if (existing.licenseText === null && licenseText !== null) {
          existing.licenseText = licenseText
          existing.copyrights = extractCopyrightLines(licenseText, existing.pkgJson)
          existing.license = existing.license ?? pkgJson.license ?? item.license ?? declaredLicense
        }
      }
    }
  }

  // 缺失许可证文件的包：用标准许可证模板补齐（并在输出中标记）。
  const fallbackUsed = []
  for (const pkg of packages.values()) {
    if (pkg.licenseText !== null) continue
    const licenseKey = pkg.license ?? pkg.declaredLicense
    const template = fallbackTexts[licenseKey]
    if (typeof template === 'function') {
      const text = template(pkg.author)
      pkg.licenseText = normalizeText(text)
      pkg.copyrights = extractCopyrightLines(pkg.licenseText, pkg.pkgJson)
      pkg.usedFallbackText = true
      fallbackUsed.push(pkg.name)
    } else if (licenseKey === 'Apache-2.0' || licenseKey === 'Apache 2.0') {
      const apache = readFileSync(join(root, 'LICENSE'), 'utf8')
      pkg.licenseText = normalizeText(apache)
      pkg.usedFallbackText = true
      fallbackUsed.push(pkg.name)
    } else {
      pkg.licenseText = normalizeText(
        `License: ${licenseKey}\n\nThis package is distributed under the ${licenseKey} license. Please refer to the package's repository (${pkg.homepage ?? 'package metadata'}) for the full license text.`,
      )
      pkg.usedFallbackText = true
      fallbackUsed.push(pkg.name)
    }
  }

  // 许可证文本去重
  const texts = []
  const textIndex = new Map()
  for (const pkg of packages.values()) {
    const text = pkg.licenseText ?? ''
    if (!textIndex.has(text)) {
      const index = texts.length
      textIndex.set(text, index)
      texts.push({ index, text, packages: [] })
    }
    const entry = texts[textIndex.get(text)]
    entry.packages.push(`${pkg.name}@${pkg.version}`)
    pkg.textIndex = entry.index
  }

  const sortedPackages = [...packages.values()].sort((a, b) =>
    a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  )
  const licenseGroups = new Map()
  for (const pkg of sortedPackages) {
    const key = pkg.license ?? pkg.declaredLicense ?? 'UNKNOWN'
    const group = licenseGroups.get(key) ?? []
    group.push(pkg)
    licenseGroups.set(key, group)
  }
  const groupKeys = [...licenseGroups.keys()].sort(
    (a, b) => (licenseGroups.get(b)?.length ?? 0) - (licenseGroups.get(a)?.length ?? 0) || a.localeCompare(b),
  )

  const lines = []
  lines.push('# Third-Party Notices')
  lines.push('')
  lines.push('> 本项目（Tiny-Agentic-Working-Plane-Apollo）采用 [Apache License 2.0](./LICENSE)；本文件列出其生产依赖（`pnpm licenses list --long --json --prod`）的第三方版权与许可证声明。')
  lines.push(`> 生成日期：${new Date().toISOString().slice(0, 10)} · 生产依赖包：${sortedPackages.length} 个（按 name@version 去重）· 许可证明细：${texts.length} 份`)
  lines.push('> 重新生成：`node scripts/generate-third-party-notices.mjs`')
  lines.push('')
  lines.push('## 许可证分布')
  lines.push('')
  lines.push('| 许可证 | 包数量 |')
  lines.push('| --- | ---: |')
  for (const key of groupKeys) lines.push(`| ${key} | ${licenseGroups.get(key)?.length ?? 0} |`)
  lines.push('')
  lines.push('## 第三方包列表')
  lines.push('')
  for (const key of groupKeys) {
    const group = licenseGroups.get(key) ?? []
    lines.push(`### ${key}（${group.length}）`, '')
    for (const pkg of group) {
      const note = pkg.usedFallbackText ? '（无独立 LICENSE 文件，使用标准许可证文本）' : ''
      lines.push(`- \`${pkg.name}@${pkg.version}\` — 许可证文本 #${pkg.textIndex + 1}${note}`)
      for (const copyright of pkg.copyrights.slice(0, 2)) {
        lines.push(`  - ${copyright}`)
      }
    }
    lines.push('')
  }
  lines.push('## 许可证文本')
  lines.push('')
  for (const entry of texts) {
    lines.push(`### 许可证文本 #${entry.index + 1}`, '')
    lines.push(`适用包：${entry.packages.join('、')}`, '')
    lines.push('````text')
    lines.push(entry.text)
    lines.push('````', '')
  }
  lines.push('## 说明', '')
  lines.push('- 本文件仅涵盖生产依赖（`dependencies` / `optionalDependencies` 的传递闭包）；开发/构建依赖（devDependencies）不随运行时分发，未列入。')
  lines.push('- 少量包在 npm 发布物中未附带独立 LICENSE 文件，使用其 `package.json` 声明的标准许可证文本补齐（已在包列表中标注）。')
  lines.push(`- 无独立 LICENSE 文件并使用标准模板补齐的包：${[...new Set(fallbackUsed)].sort().join('、') || '无'}。`)
  lines.push('- 分发构建产物（`dist/` / `dist-server/` / Docker 镜像）时，请将本文件与 `LICENSE`、`NOTICE` 一并随包提供，以保留第三方版权与许可声明。')
  lines.push('- 本文件为工程合规辅助记录，不构成法律意见；如有商业分发或合规疑问请咨询专业法律顾问。')
  lines.push('')

  const content = lines.join('\n')
  writeFileSync(outputPath, content, 'utf8')
  console.log(
    `Generated ${outputPath}: ${sortedPackages.length} production packages, ${texts.length} license texts, ${(content.length / 1024).toFixed(1)} KB`,
  )
}

main()
