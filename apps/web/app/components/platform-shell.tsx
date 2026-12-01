"use client";

import { ChevronDown, LogOut, Menu, Moon, Sun, PanelLeftClose, PanelLeftOpen, Search, ShieldCheck, SunMedium, UserRound, X } from "lucide-react";
import { Button } from "./ui/button";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { api, assetURL, csrfToken, onSessionExpired } from "../lib/api";
import { breadcrumbFor, navHrefFor, navigation, routeRequirement } from "../lib/navigation";
import { hasPermission } from "../lib/permissions";
import { useRealtimeSocket } from "../lib/realtime";
import { applyAccentColor, currentTheme, setTheme, type Theme } from "../lib/theme";
import { LANG, setLang } from "../lib/i18n";
import type {
  AuthMode,
  ConnectionState,
  SiteSettings,
  User,
} from "../lib/types";
import { AuthScreen } from "./auth-screen";
import { CommandPalette, NavLink } from "./command-palette";
import { HealthBell } from "./health-bell";
import { LivePulse } from "./live-pulse";
import { Toaster } from "./ui/sonner";
import { t } from "../lib/i18n";


const DEFAULT_SITE_SETTINGS: SiteSettings = {
  siteName: "YGATE",
  logoUrl: null,
  accentColor: "teal",
  updatedAt: "",
};
const BUILD_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || "dev";
// Jenkins releases are "jenkins-<build>-<12-char sha>"; show "#<build> · <7-char sha>".
const VERSION_LABEL = BUILD_VERSION.replace(/^jenkins-(\d+)-([0-9a-f]{7})[0-9a-f]*$/i, "#$1 · $2");

type SessionContext = {
  user: User;
  liveState: ConnectionState;
  lastLiveAt: string | null;
  updateCurrentUser: (user: User) => void;
  siteSettings: SiteSettings;
  updateSiteSettings: (settings: SiteSettings) => void;
};

const PlatformSessionContext = createContext<SessionContext | null>(null);

export function usePlatformSession() {
  const value = useContext(PlatformSessionContext);
  if (!value)
    throw new Error("usePlatformSession must be used inside PlatformShell");
  return value;
}

export function PlatformShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [gatewayOnline, setGatewayOnline] = useState(false);
  const [lastLiveAt, setLastLiveAt] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [siteSettings, setSiteSettings] = useState<SiteSettings>(
    DEFAULT_SITE_SETTINGS,
  );
  const [sessionExpired, setSessionExpired] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [theme, setThemeState] = useState<Theme>("light");
  useEffect(() => setThemeState(currentTheme()), []);
  const crumbs = breadcrumbFor(pathname);
  const navPath = navHrefFor(pathname);
  const menusRef = useRef<HTMLElement>(null);
  const signedIn = useRef(false);
  signedIn.current = Boolean(user);

  // The session cookie can lapse long after the initial /auth/me, so drop back
  // to the login screen the moment any request comes back 401 instead of
  // leaving a shell that looks signed in but can no longer load anything.
  // ponytail: reacts to the next request, so an idle tab keeps showing the
  // shell until something is clicked; add an /auth/me heartbeat if that matters.
  useEffect(
    () =>
      onSessionExpired(() => {
        // A 401 before anyone signed in is just the logged-out first visit.
        if (!signedIn.current) return;
        setUser(null);
        setSessionExpired(true);
      }),
    [],
  );

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");
    const verify = new URLSearchParams(window.location.search).get("verify");
    if (verify) setAuthMode("verify");
    else if (token) setAuthMode("reset");

    void (async () => {
      try {
        const response = await api("/api/v1/auth/me");
        setGatewayOnline(response.status !== 502);
        if (response.ok) setUser((await response.json()) as User);
      } catch {
        setGatewayOnline(false);
      } finally {
        setLoading(false);
      }
    })();

    void (async () => {
      try {
        const response = await api("/api/v1/site-settings");
        if (response.ok)
          setSiteSettings((await response.json()) as SiteSettings);
      } catch {
        // keep DEFAULT_SITE_SETTINGS
      }
    })();
  }, []);

  useEffect(() => {
    applyAccentColor(siteSettings.accentColor, theme);
  }, [siteSettings.accentColor, theme]);

  useEffect(() => {
    if (!user) return;
    const required = routeRequirement(pathname);
    if (required && !hasPermission(user, required)) router.replace("/");
  }, [user, pathname, router]);

  // Collapsed sidebar is a per-browser convenience.
  useEffect(() => {
    try { setCollapsed(localStorage.getItem("ygate.sidebar.collapsed") === "1"); } catch { /* storage blocked */ }
  }, []);
  function toggleCollapsed() {
    const next = !collapsed;
    setCollapsed(next);
    try { localStorage.setItem("ygate.sidebar.collapsed", next ? "1" : "0"); } catch { /* storage blocked */ }
  }

  // Ctrl/Cmd+K opens the page switcher from anywhere; a click outside closes
  // the user menu (<details>).
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(true);
      }
      if (event.key === "Escape") closeMenus();
    }
    function onPointer(event: PointerEvent) {
      const target = event.target as Node;
      for (const menu of menusRef.current?.querySelectorAll("details[open]") ?? []) {
        if (!menu.contains(target)) (menu as HTMLDetailsElement).open = false;
      }
    }
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, []);

  function closeMenus(keep?: Element) {
    for (const menu of menusRef.current?.querySelectorAll("details") ?? []) {
      if (menu !== keep) menu.open = false;
    }
  }

  const liveState = useRealtimeSocket(
    undefined,
    (message) => setLastLiveAt(message.sentAt),
    Boolean(user),
  );

  async function logout() {
    await api("/api/v1/auth/logout", {
      method: "POST",
      headers: { "X-CSRF-Token": csrfToken() },
    });
    setUser(null);
  }

  if (loading) {
    return (
      <main className="loading-screen" role="status" aria-label={t("กำลังโหลด")} suppressHydrationWarning>
        <div className="boot">
          <span className="boot-mark"><SunMedium size={30} aria-hidden /></span>
          <strong>YGATE</strong>
          <small>Solar SCADA</small>
          <span className="boot-track" aria-hidden><i /></span>
        </div>
      </main>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        mode={authMode}
        gatewayOnline={gatewayOnline}
        siteSettings={siteSettings}
        initialError={
          sessionExpired ? t("เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง") : ""
        }
        onModeChange={setAuthMode}
        onLogin={(nextUser) => {
          setUser(nextUser);
          setGatewayOnline(true);
          setSessionExpired(false);
        }}
      />
    );
  }

  const visibleNav = navigation
    .map((entry) => ({ ...entry, items: entry.items.filter((item) => !item.requires || hasPermission(user, item.requires)) }))
    .filter((entry) => entry.items.length > 0);

  return (
    <PlatformSessionContext.Provider
      value={{
        user,
        liveState,
        lastLiveAt,
        updateCurrentUser: setUser,
        siteSettings,
        updateSiteSettings: setSiteSettings,
      }}
    >
      <Toaster />
      <main className="app-shell" data-collapsed={collapsed}>
        {/* Sidebar on desktop, drawer on mobile. */}
        <aside className={navOpen ? "sidebar sidebar-open" : "sidebar"} aria-label={t("เมนูหลัก")}>
          <Brand siteSettings={siteSettings} />
          <Button variant="bare" className="mobile-close" onClick={() => setNavOpen(false)} title={t("ปิดเมนู")} aria-label={t("ปิดเมนู")}><X size={20} /></Button>
          <nav>
            {/* Monitoring and the group holding the current page start open; the
                rest fold so the menu fits without scrolling. Icon-only mode shows all. */}
            {visibleNav.map(({ group, items }, index) => (
              <details className="nav-group" key={group} open={collapsed || index === 0 || items.some((item) => item.href === navPath)}>
                <summary className="nav-group-label">{group}<ChevronDown size={14} aria-hidden /></summary>
                {items.map((item) => <NavLink key={item.href} item={item} pathname={navPath} onNavigate={() => setNavOpen(false)} />)}
              </details>
            ))}
          </nav>
          <div className="sidebar-foot">
            <small className="build-version" title={`Version ${BUILD_VERSION}`}>{VERSION_LABEL}</small>
            <Button variant="bare" className="collapse-button" onClick={toggleCollapsed} title={collapsed ? t("ขยายเมนู") : t("ย่อเมนู")} aria-label={collapsed ? t("ขยายเมนู") : t("ย่อเมนู")} aria-expanded={!collapsed}>
              {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
            </Button>
          </div>
        </aside>
        {navOpen && <Button variant="bare" className="nav-scrim" onClick={() => setNavOpen(false)} aria-label={t("ปิดเมนู")} />}

        <section className="workspace">
          <header className="topbar" ref={menusRef}>
            <Button variant="bare" className="menu-button" onClick={() => setNavOpen(true)} title={t("เปิดเมนู")} aria-label={t("เปิดเมนู")}><Menu size={20} /></Button>
            <ol className="breadcrumb" aria-label="Breadcrumb">
              {crumbs.map((crumb, index) => index === crumbs.length - 1
                ? <li key={crumb.label} aria-current="page">{crumb.label}</li>
                : <li key={crumb.label}>{crumb.href ? <Link href={crumb.href}>{crumb.label}</Link> : crumb.label}</li>)}
            </ol>
            <div className="topbar-actions">
              <button type="button" className="search-trigger" onClick={() => setPaletteOpen(true)} aria-label={t("ค้นหาหน้า (Ctrl+K)")}>
                <Search size={16} aria-hidden /><span>{t("ค้นหาหน้า…")}</span><kbd>Ctrl K</kbd>
              </button>
              <div className={`live-chip ${liveState}`} role="status" title={`Realtime: ${liveState}`} aria-label={`Realtime: ${liveState}`}>
                <LivePulse state={liveState} />
                <span>{liveState === "connected" ? "Live" : liveState === "connecting" ? "Connecting" : "Offline"}</span>
              </div>
              <div className="pref" role="group" aria-label={t("ภาษา")}>
                <button type="button" lang="th" aria-pressed={LANG === "th"} onClick={() => LANG !== "th" && setLang("th")}>TH</button>
                <button type="button" lang="en" aria-pressed={LANG === "en"} onClick={() => LANG !== "en" && setLang("en")}>EN</button>
              </div>
              <button
                type="button"
                className="pref-button"
                onClick={() => { const next = theme === "dark" ? "light" : "dark"; setTheme(next); setThemeState(next); }}
                aria-label={theme === "dark" ? t("เปลี่ยนเป็นโหมดสว่าง") : t("เปลี่ยนเป็นโหมดมืด")}
                title={theme === "dark" ? t("โหมดสว่าง") : t("โหมดมืด")}
              >
                {theme === "dark" ? <Sun size={16} aria-hidden /> : <Moon size={16} aria-hidden />}
              </button>
              {hasPermission(user, "device:read") && <HealthBell onOpen={closeMenus} onNavigate={() => closeMenus()} />}
              <details className="user-menu" onToggle={(event) => { if (event.currentTarget.open) closeMenus(event.currentTarget); }}>
                <summary aria-label={t("เมนูบัญชีผู้ใช้")} title={user.displayName}><UserRound size={18} /></summary>
                <div className="menu-panel">
                  <div className="menu-head"><strong>{user.displayName}</strong><small>{user.email}</small></div>
                  <Link className="nav-item" href="/profile" onClick={() => closeMenus()}><UserRound size={16} aria-hidden /><span>My Profile</span></Link>
                  {hasPermission(user, "session:read") && <Link className="nav-item" href="/sessions" onClick={() => closeMenus()}><ShieldCheck size={16} aria-hidden /><span>My Sessions</span></Link>}
                  <button type="button" className="nav-item danger" onClick={() => void logout()}><LogOut size={16} aria-hidden /><span>{t("ออกจากระบบ")}</span></button>
                </div>
              </details>
            </div>
          </header>
          {children}
        </section>
      </main>
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        items={visibleNav.flatMap(({ group, items }) => items.map((item) => ({ ...item, group })))}
      />
    </PlatformSessionContext.Provider>
  );
}

function Brand({ siteSettings }: { siteSettings: SiteSettings }) {
  const mark = (
    <span className="brand-mark">
      {siteSettings.logoUrl ? <img src={assetURL(siteSettings.logoUrl)} alt="" /> : <SunMedium size={18} aria-hidden />}
    </span>
  );
  return (
    <Link href="/" className="brand-lockup">
      {mark}
      <div><strong>{siteSettings.siteName}</strong><small>Solar SCADA</small></div>
    </Link>
  );
}
