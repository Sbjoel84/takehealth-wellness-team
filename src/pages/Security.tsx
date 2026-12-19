import { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageLoader } from "@/components/ui/PageLoader";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/services/api";
import { authService } from "@/services/authService";
import { errorText } from "@/services/ecosystem";
import { PasswordInput } from "@/components/ui/password-input";

interface Setup { totpURI: string; backupCodes: string[]; image: string }

/** Two-step sign-in, and a person's rights over their data. */
export default function Security() {
  const { user, isLoading } = useAuth();
  const { toast } = useToast();
  const [on, setOn] = useState(() => !!authService.getStoredUser<{ twoFactorEnabled?: boolean }>()?.twoFactorEnabled);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<Setup | null>(null);
  const [busy, setBusy] = useState(false);

  if (isLoading) return <PageLoader />;
  if (!user) return <Navigate to="/login" replace />;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast({ title: "That didn't work", description: errorText(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  const remember = (twoFactorEnabled: boolean) => {
    authService.storeAuthData({ user: { ...authService.getStoredUser<object>(), twoFactorEnabled } });
    setOn(twoFactorEnabled);
    setPassword("");
  };

  const begin = () => run(async () => {
    const r = await apiRequest<{ totpURI: string; backupCodes: string[] }>("/api/auth/two-factor/enable", "POST", { password });
    setSetup({ ...r, image: await QRCode.toDataURL(r.totpURI, { margin: 1, width: 220 }) });
  });
  const confirm = () => run(async () => {
    await apiRequest("/api/auth/two-factor/verify-totp", "POST", { code: code.trim() });
    remember(true);
    setSetup(null);
    toast({ title: "Two-step sign-in is on" });
  });
  const turnOff = () => run(async () => {
    await apiRequest("/api/auth/two-factor/disable", "POST", { password });
    remember(false);
    toast({ title: "Two-step sign-in is off" });
  });
  const download = () => run(async () => {
    const data = await apiRequest("/api/account/export");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    link.download = "my-takehealth-data.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });
  const requestDeletion = () => {
    if (!window.confirm("Ask TakeHealth to delete your account and data?")) return;
    void run(async () => {
      await apiRequest("/api/account/deletion-request", "POST", {});
      toast({ title: "Request sent", description: "We'll contact you. Some records, such as payments, must be kept by law." });
    });
  };

  const passwordField = (
    <div className="space-y-2">
      <Label htmlFor="password">Your password</Label>
      <PasswordInput id="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
    </div>
  );

  return (
    <main className="mx-auto max-w-xl space-y-6 p-6">
      <div>
        <Link to="/" className="text-sm text-primary hover:underline">Back to the website</Link>
        <h1 className="mt-2 text-2xl font-bold">Security &amp; privacy</h1>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Two-step sign-in {on ? "is on" : ""}</CardTitle>
          <CardDescription>After your password, you enter a code from an authenticator app, such as Google Authenticator.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {setup ? (
            <>
              <p className="text-sm">1. Scan this with your authenticator app.</p>
              <img src={setup.image} alt="QR code for your authenticator app" width={220} height={220} />
              <p className="text-sm">2. Save these backup codes somewhere safe. Each works once if you lose your phone. They are not shown again.</p>
              <pre className="rounded bg-muted p-3 text-sm">{setup.backupCodes.join("\n")}</pre>
              <div className="space-y-2">
                <Label htmlFor="code">3. Enter the 6-digit code from the app</Label>
                <Input id="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
              </div>
              <Button onClick={confirm} disabled={busy || code.trim().length !== 6}>Turn on</Button>
            </>
          ) : (
            <>
              {passwordField}
              <Button onClick={on ? turnOff : begin} variant={on ? "outline" : "default"} disabled={busy || !password}>
                {on ? "Turn off" : "Set up"}
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Your data</CardTitle>
          <CardDescription>Download a copy of what we hold about you, or ask us to delete it. <Link to="/privacy" className="underline">Privacy policy</Link></CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <Button variant="outline" onClick={download} disabled={busy}>Download my data</Button>
          <Button variant="outline" onClick={requestDeletion} disabled={busy}>Ask to delete my data</Button>
        </CardContent>
      </Card>
    </main>
  );
}
