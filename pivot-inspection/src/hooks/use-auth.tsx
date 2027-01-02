import { createContext, useContext } from "react";

export interface AuthState {
  /** undefined while the session is still loading */
  email: string | null | undefined;
  /** Supabase user id of the signed-in user. Undefined while loading, null when signed out. */
  userId?: string | null | undefined;
}

export const AuthContext = createContext<AuthState>({ email: undefined });
export const useAuth = () => useContext(AuthContext);
