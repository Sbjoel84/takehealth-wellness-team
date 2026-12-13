import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { ApiError } from "@/services/api";
import { enquiryService } from "@/services/enquiryService";

/** There is no mailing list yet, so sign-ups reach staff under Messages > Website enquiries. */
export function NewsletterForm() {
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await enquiryService.send({
        name: email,
        email,
        phone: "",
        service: "Newsletter",
        message: "Please add me to the newsletter.",
      });
      toast({ title: "Thank you for subscribing" });
      setEmail("");
    } catch (err) {
      toast({
        title: "That didn't work",
        description: err instanceof ApiError ? err.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex w-full md:w-auto gap-2">
      <Input
        type="email"
        required
        aria-label="Email address"
        placeholder="Enter your email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className="bg-white/10 border-white/30 text-white placeholder:text-white/50 w-full md:w-72"
      />
      <Button type="submit" variant="secondary" disabled={busy}>Subscribe</Button>
    </form>
  );
}
