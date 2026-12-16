// verify-issuers.mjs —— 校验 trusted-keys.json + trusted-issuers.json 的复合 keyId / 交叉引用 / 临期。
// 退出码：0 全绿 / 1 error（复合 keyId 错·公钥缺/占位·交叉引用断裂·非 ed25519）/ 2 warning（临期）。
import { readFileSync } from 'node:fs'
import { createPublicKey } from 'node:crypto'

const root = new URL('..', import.meta.url)
const keys = JSON.parse(readFileSync(new URL('policy/keys/trusted-keys.json', root), 'utf8'))
const issuers = JSON.parse(readFileSync(new URL('policy/keys/trusted-issuers.json', root), 'utf8'))

let errors = 0
let warnings = 0

for (const [issuer, rec] of Object.entries(issuers.issuers ?? {})) {
  if (!issuer.includes('/')) {
    console.error(`[error] issuer 非复合名（缺 owner）：${issuer}`)
    errors++
    continue
  }
  for (const kid of rec.keys ?? []) {
    const composite = `${issuer}/${kid}`
    const keyRec = keys[composite]
    if (keyRec === undefined) {
      console.error(`[error] 交叉引用断裂：${composite} 不在 trusted-keys.json`)
      errors++
      continue
    }
    if (keyRec.status !== 'active') {
      console.error(`[error] 公钥非 active：${composite}`)
      errors++
      continue
    }
    if (!keyRec.pub || keyRec.pub.startsWith('TODO')) {
      console.error(`[error] 公钥缺/占位：${composite}`)
      errors++
      continue
    }
    try {
      const pk = createPublicKey(keyRec.pub)
      if (pk.asymmetricKeyType !== 'ed25519') {
        console.error(`[error] 公钥非 ed25519：${composite}`)
        errors++
      }
    } catch {
      console.error(`[error] 公钥解析失败：${composite}`)
      errors++
    }
  }
  if (rec.validUntil) {
    const days = (Date.parse(rec.validUntil) - Date.now()) / 86_400_000
    if (days < 30) {
      console.warn(`[warn] issuer 临期（约 ${Math.round(days)} 天）：${issuer} validUntil=${rec.validUntil}`)
      warnings++
    }
  }
}

if (errors > 0) {
  console.error(`verify-issuers: ${errors} error(s)`)
  process.exit(1)
}
if (warnings > 0) {
  console.warn(`verify-issuers: ${warnings} warning(s)`)
  process.exit(2)
}
console.log('verify-issuers: all green')
process.exit(0)
