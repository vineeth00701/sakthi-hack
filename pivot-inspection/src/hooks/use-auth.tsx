import { createContext, useContext } from "react";

export interface AuthState {
  /** undefined while the session is still loading */
  email: string | null | undefined;
}

export const AuthContext = createContext<AuthState>({ email: undefined });
export const useAuth = () => useContext(AuthContext);
