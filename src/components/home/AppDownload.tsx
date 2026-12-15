import type { ReactNode } from "react";
import { Apple, Brain, Dumbbell, Salad, Smile } from "lucide-react";

// Paste each store link here once the app is published. Until then the button
// says "Coming soon" and cannot be clicked.
const PLAY_STORE_URL = "";
const APP_STORE_URL = "";

/** The Google Play logo, in its official colours. */
const GooglePlayIcon = () => (
  <svg viewBox="0 0 256 283" className="h-6 w-6 shrink-0" aria-hidden="true">
    <path fill="#EA4335" d="M119.553 134.916 1.06 259.061a32.14 32.14 0 0 0 47.062 19.071l133.327-75.934z" />
    <path fill="#FBBC04" d="M239.37 113.814 181.715 80.79l-64.898 56.95 65.162 64.28 57.216-32.67a31.345 31.345 0 0 0 0-55.537z" />
    <path fill="#4285F4" d="M1.06 23.487A30.6 30.6 0 0 0 0 31.61v219.327a32.3 32.3 0 0 0 1.06 8.124l122.555-120.966z" />
    <path fill="#34A853" d="m120.436 141.274 61.278-60.483L48.564 4.503A32.85 32.85 0 0 0 32.051 0C17.644-.028 4.978 9.534 1.06 23.399z" />
  </svg>
);

function StoreButton({ url, store, icon }: { url: string; store: string; icon: ReactNode }) {
  const className =
    "inline-flex items-center gap-2.5 rounded-xl border border-white/30 bg-black/80 px-4 py-2 text-left text-white";
  const content = (
    <>
      {icon}
      <span className="leading-tight">
        <span className="block text-[11px] text-white/80">{url ? "Download on" : "Coming soon to"}</span>
        <span className="block whitespace-nowrap text-sm font-semibold">{store}</span>
      </span>
    </>
  );
  return url ? (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`${className} transition-colors hover:bg-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white`}
    >
      {content}
    </a>
  ) : (
    <span className={className}>{content}</span>
  );
}

export function StoreButtons({ className = "" }: { className?: string }) {
  return (
    <div className={`flex gap-3 ${className}`}>
      <StoreButton url={PLAY_STORE_URL} store="Google Play" icon={<GooglePlayIcon />} />
      <StoreButton url={APP_STORE_URL} store="App Store" icon={<Apple className="h-6 w-6 shrink-0 fill-current" />} />
    </div>
  );
}

const tiles = [
  { icon: Dumbbell, label: "Gym" },
  { icon: Salad, label: "Nutrition" },
  { icon: Smile, label: "Dental" },
  { icon: Brain, label: "Counselling" },
];

/** A drawing of the app on a phone, with the store buttons under it. */
export function AppDownload() {
  return (
    <div className="flex flex-col items-center gap-5">
      <div
        role="img"
        aria-label="The takehealth app on a phone"
        className="w-52 rounded-[2.25rem] border-[7px] border-neutral-900 bg-white shadow-2xl"
      >
        <div className="mx-auto h-4 w-20 rounded-b-xl bg-neutral-900" />
        <div className="space-y-3 px-3 pb-5 pt-2">
          <img src="/logo.svg" alt="" className="mx-auto h-20 w-full object-contain" />
          <div className="rounded-xl bg-primary px-3 py-2.5 text-primary-foreground">
            <p className="text-xs font-semibold">Your wellness, in one app</p>
            <p className="mt-0.5 text-[10px] text-primary-foreground/80">Book visits and track your health</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {tiles.map(({ icon: Icon, label }) => (
              <div key={label} className="rounded-xl bg-accent px-2 py-2.5 text-center">
                <Icon className="mx-auto h-5 w-5 text-primary" />
                <p className="mt-1 text-[10px] font-medium text-foreground">{label}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
      <StoreButtons />
    </div>
  );
}
