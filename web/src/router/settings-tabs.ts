export const settingsTabs = {
  general: [
    { key: 'account', label: '账号管理', icon: 'i-carbon-user-profile' },
    { key: 'users', label: '用户管理', icon: 'i-carbon-user-multiple' },
    { key: 'system', label: '系统设置', icon: 'i-carbon-settings' },
  ],
  configuration: [
    { key: 'strategy', label: '策略设置', icon: 'i-carbon-settings-adjust' },
    { key: 'automation', label: '自动控制', icon: 'i-carbon-settings-adjust' },
  ],
} as const

export type SettingsSection = keyof typeof settingsTabs

export function resolveSettingsTab(section: SettingsSection, query: unknown, stored: string | null, canManageUsers = false) {
  const tabs = settingsTabs[section].filter(tab => tab.key !== 'users' || canManageUsers)
  return (tabs.find(tab => tab.key === query) ?? tabs.find(tab => tab.key === stored) ?? settingsTabs[section][0]).key
}

export function legacyConfigurationRoute(name: unknown, tab: unknown) {
  if (!settingsTabs.configuration.some(item => item.key === tab))
    return undefined
  if (name === 'Settings')
    return 'Configuration'
  if (name === 'ranch-Settings')
    return 'ranch-Configuration'
  return undefined
}
