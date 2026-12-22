import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router";
import { useAuth } from "../lib/auth.jsx";
import { ROLE_LABEL } from "../lib/format.js";
import { currentSubscription, pushSupported, turnOffPush, turnOnPush } from "../lib/push.js";
import { useOnline } from "./ui.jsx";

// Frame around every logged-in screen: top bar, offline banner, bottom tabs.
export default function Layout() {
  const { user, logout } = useAuth();
  const online = useOnline();
  const isStaff = user.role !== "TENANT";

  const tabs = {
    LANDLORD: [
      { to: "/", label: "Requests", icon: ListIcon, end: true },
      { to: "/properties", label: "Properties", icon: HomeIcon },
      { to: "/charges", label: "Charges", icon: WalletIcon },
      { to: "/summary", label: "Summary", icon: ChartIcon },
    ],
    VERIFIER: [
      { to: "/", label: "Follow-ups", icon: CheckIcon, end: true },
      { to: "/jobs", label: "All jobs", icon: ListIcon },
      { to: "/summary", label: "Summary", icon: ChartIcon },
    ],
    TENANT: [
      { to: "/", label: "My requests", icon: ListIcon, end: true },
      { to: "/new", label: "Report issue", icon: PlusIcon },
      { to: "/charges", label: "Charges", icon: WalletIcon },
    ],
  }[user.role];

  return (
    <div className="mx-auto flex min-h-full max-w-xl flex-col">
      <header className="sticky top-0 z-10 border-b border-line bg-white/95 backdrop-blur">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <img src="/pwa-192.png" alt="" className="size-8 rounded-lg" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold leading-tight">{user.name}</p>
              <p className="truncate text-xs text-muted">
                {user.role !== "TENANT"
                  ? ROLE_LABEL[user.role]
                  : user.unit
                    ? `${user.unit.property.name}, ${user.unit.label}`
                    : "No unit linked yet"}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <PushToggle />
            <button onClick={logout} className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted hover:bg-ground">
              Log out
            </button>
          </div>
        </div>
        {!online && (
          <div className="bg-slate-800 px-4 py-2 text-sm text-white">
            You're offline. {isStaff ? "Showing the last saved list." : "New reports will be sent when you're back online."}
          </div>
        )}
      </header>

      <main className="flex-1 px-4 pt-4 pb-28">
        <Outlet />
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-white pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto flex max-w-xl">
          {tabs.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-1 flex-col items-center gap-0.5 py-2.5 text-xs font-medium ${isActive ? "text-brand-700" : "text-muted"}`
              }
            >
              <Icon />
              {label}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}

const iconProps = { width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };
const ListIcon = () => (
  <svg {...iconProps}>
    <path d="M9 6h11M9 12h11M9 18h11" />
    <circle cx="4.5" cy="6" r="1" />
    <circle cx="4.5" cy="12" r="1" />
    <circle cx="4.5" cy="18" r="1" />
  </svg>
);
const PlusIcon = () => (
  <svg {...iconProps}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 8v8M8 12h8" />
  </svg>
);
const WalletIcon = () => (
  <svg {...iconProps}>
    <rect x="3" y="6" width="18" height="13" rx="2" />
    <path d="M3 10h18M16 14.5h2" />
  </svg>
);
// The bell in the top bar: turns push notifications on or off for this device.
function PushToggle() {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    currentSubscription()
      .then((sub) => setOn(Boolean(sub) && Notification.permission === "granted"))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(""), 6000);
    return () => clearTimeout(t);
  }, [message]);

  if (!pushSupported()) return null;

  async function toggle() {
    setBusy(true);
    try {
      if (on) {
        await turnOffPush();
        setOn(false);
        setMessage("Notifications are off on this device.");
      } else {
        await turnOnPush();
        setOn(true);
        setMessage("Notifications are on. You'll hear about updates even when the app is closed.");
      }
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative">
      <button
        onClick={toggle}
        disabled={busy}
        aria-pressed={on}
        aria-label={on ? "Turn notifications off" : "Turn notifications on"}
        title={on ? "Notifications on" : "Turn on notifications"}
        className={`rounded-lg p-1.5 hover:bg-ground ${on ? "text-brand-700" : "text-muted"}`}
      >
        <BellIcon filled={on} />
      </button>
      {message && (
        <p role="status" className="absolute top-10 right-0 z-20 w-64 rounded-xl bg-slate-800 p-3 text-xs text-white shadow-lg">
          {message}
        </p>
      )}
    </div>
  );
}

const BellIcon = ({ filled }) => (
  <svg {...iconProps} width={22} height={22} fill={filled ? "currentColor" : "none"}>
    <path d="M6 9a6 6 0 0 1 12 0c0 5 2 6.5 2 6.5H4S6 14 6 9" />
    <path d="M10 19a2 2 0 0 0 4 0" fill="none" />
  </svg>
);
const ChartIcon = () => (
  <svg {...iconProps}>
    <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
  </svg>
);
const CheckIcon = () => (
  <svg {...iconProps}>
    <rect x="4" y="3" width="16" height="18" rx="2" />
    <path d="m8.5 12 2.5 2.5 4.5-5" />
  </svg>
);
const HomeIcon = () => (
  <svg {...iconProps}>
    <path d="M3 11.5 12 4l9 7.5" />
    <path d="M5 10v10h14V10" />
  </svg>
);
