import { installDemoAssetRewriter } from './asset-rewrite'
import { installDemoMockServer, setDemoRole } from './mock-server'

export function bootstrapDemoMode() {
  installDemoAssetRewriter()
  installDemoMockServer()
  // 默认以管理员演示视角免登录进入主面板，并挂载已在线的演示账号
  const existingRole = (() => {
    try {
      const raw = JSON.parse(localStorage.getItem('user_info') || 'null')
      return raw?.role === 'user' ? 'user' : 'admin'
    }
    catch {
      return 'admin'
    }
  })()
  setDemoRole(existingRole)
  try {
    if (!localStorage.getItem('current_account_id'))
      localStorage.setItem('current_account_id', 'demo-wx-1')
  }
  catch {}
}
