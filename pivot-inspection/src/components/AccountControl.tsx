import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";

/** Header control that follows the session: Sign in, or the account and Sign out. */
export function AccountControl() {
  const { email } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  if (email === undefined) return null;
  if (email === null) {
    return (
      <Link to="/auth" className="btn">
        Sign in
      </Link>
    );
  }
  const signOut = async () => {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  };
  return (
    <div className="account">
      <span title={email}>{email}</span>
      <button type="button" className="btn" onClick={signOut}>
        Sign out
      </button>
    </div>
  );
}
