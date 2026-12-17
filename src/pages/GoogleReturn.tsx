import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { authService } from "@/services/authService";

/** Where Google sends people back. Keeps the signed-in user, then reloads into the app. */
const GoogleReturn = () => {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    authService.getCurrentUser()
      .then((user) => {
        if (!user) return setFailed(true);
        authService.storeAuthData({ user });
        window.location.replace("/portal");
      })
      .catch(() => setFailed(true));
  }, []);
  return (
    <div className="flex min-h-screen items-center justify-center p-6 text-center">
      {failed ? (
        <p>Google sign-in did not work. It only works for an account you already have.{" "}
          <Link className="underline" to="/login">Sign in with your password</Link>.</p>
      ) : <p>Signing you in…</p>}
    </div>
  );
};

export default GoogleReturn;
