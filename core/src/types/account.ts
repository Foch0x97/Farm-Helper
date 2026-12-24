export {};
export interface Account {
  id: string;
  name: string;
  code: string;
  platform: string;
  uin: string;
  qq: string;
  avatar: string;
  nick?: string;
  autoName?: boolean;
  gameGid?: number;
  gid?: string;
  sessionGeneration?: string;
  pendingWxIdentity?: boolean;
  ownerId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AccountsData {
  accounts: Account[];
  nextId: number;
}
