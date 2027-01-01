import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { useAuth } from "@/hooks/use-auth";
import { lovable } from "@/integrations/lovable";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in – PIVOT" },
      { name: "description", content: "Sign in to PIVOT to read drawings automatically and keep your inspection layouts." },
      { property: "og:title", content: "Sign in – PIVOT" },
      { property: "og:description", content: "Sign in to PIVOT to read drawings automatically and keep your inspection layouts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const { email } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Already signed in (or just returned from Google): go to the workspace
  useEffect(() => {
    if (email) void navigate({ to: "/workspace", replace: true });
  }, [email, navigate]);

  const signIn = async () => {
    setBusy(true);
    setError("");
    const result = await lovable.auth.signInWithOAuth("google", { redirect_uri: window.location.origin });
    if (result.error) {
      setError("Sign-in did not complete. Please try again.");
      setBusy(false);
      return;
    }
    if (result.redirected) return;
    void navigate({ to: "/workspace", replace: true });
  };

  return (
    <div className="auth">
      <div className="auth-card">
        <div className="brand" aria-label="PIVOT">
          <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
            <circle cx="13" cy="13" r="10.5" className="b-ring" />
            <path d="M20.5 20.5 29 29" className="b-line" />
            <circle cx="29" cy="29" r="2" className="b-dot" />
            <text x="13" y="17.6" textAnchor="middle" className="b-num">1</text>
          </svg>
          <h1>PIVOT</h1>
        </div>
        <h2>Sign in</h2>
        <p>Signing in lets PIVOT read dimensions from your drawings and keep your saved and released layouts private to you.</p>
        <button type="button" className="gbtn" onClick={signIn} disabled={busy}>
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
            <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
            <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
            <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
          </svg>
          Continue with Google
        </button>
        {error ? <p className="err" role="alert">{error}</p> : null}
        <p>
          <Link to="/workspace">Back to the workspace</Link>
        </p>
      </div>
    </div>
  );
}
