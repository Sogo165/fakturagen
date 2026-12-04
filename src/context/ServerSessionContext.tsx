import { createContext, useContext } from 'react';

export interface ServerSessionValue {
  email: string;
  logout: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
}

export const ServerSessionContext = createContext<ServerSessionValue | null>(null);

export function useServerSession() {
  return useContext(ServerSessionContext);
}
