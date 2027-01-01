export const settingsTabs = {
  general: [
    { key: 'account', label: '账号管理', icon: 'i-carbon-user-profile', adminOnly: true },
    { key: 'users', label: '用户管理', icon: 'i-carbon-user-multiple', adminOnly: true },
    { key: 'notifications', label: '通知设置', icon: 'i-carbon-notification' },
    { key: 'security', label: '账户安全', icon: 'i-carbon-locked' },
    { key: 'security-audit', label: '安全审计', icon: 'i-carbon-security', adminOnly: true },
    { key: 'system', label: '系统设置', icon: 'i-carbon-settings' },
  ],
  configuration: [
    { key: 'strategy', label: '策略设置', icon: 'i-carbon-settings-adjust' },
    { key: 'automation', label: '自动控制', icon: 'i-carbon-settings-adjust' },
    { key: 'monitor', label: '运行监控', icon: 'i-carbon-activity' },
  ],
} as const

export type SettingsSection = keyof typeof settingsTabs

export function visibleSettingsTabs(section: SettingsSection, canManageUsers: boolean) {
  if (section === 'general' && !canManageUsers) {
    return [
      { key: 'account', label: '账号管理', icon: 'i-carbon-user-profile' },
      { key: 'personal', label: '面板设置', icon: 'i-carbon-settings' },
    ]
  }
  return settingsTabs[section].filter(tab => !('adminOnly' in tab && tab.adminOnly) || canManageUsers)
}

export function resolveSettingsTab(section: SettingsSection, query: unknown, stored: string | null, canManageUsers = false) {
  const tabs = visibleSettingsTabs(section, canManageUsers)
  if (section === 'general' && !canManageUsers) {
    if (query === 'account' || query === 'personal')
      return query
    if (query !== undefined && query !== null && String(query).trim() !== '')
      return 'personal'
    return stored === 'account' || stored === 'personal' ? stored : 'personal'
  }
  const legacySystemTab = (value: unknown) => value === 'official-resources' || value === 'runtime-diagnostics'
  if (section === 'general' && canManageUsers && (legacySystemTab(query) || (!query && legacySystemTab(stored))))
    return 'system'
  return (tabs.find(tab => tab.key === query) ?? tabs.find(tab => tab.key === stored) ?? tabs[0]!).key
}

export function legacyConfigurationRoute(name: unknown, tab: unknown) {
  if (!settingsTabs.configuration.some(item => item.key === tab))
    return undefined
  if (name === 'Settings')
    return 'Configuration'
  if (name === 'ranch-Settings')
    return 'ranch-Configuration'
  if (name === 'restaurant-Settings')
    return 'restaurant-Configuration'
  return undefined
}
