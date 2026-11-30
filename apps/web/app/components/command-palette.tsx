"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { t } from "../lib/i18n";

type NavItem = { href: string; label: string; icon: ComponentType<{ size?: number; "aria-hidden"?: boolean }> };

export function NavLink({ item, pathname, onNavigate }: { item: NavItem; pathname: string; onNavigate?: () => void }) {
  const { href, label, icon: Icon } = item;
  const active = pathname === href;
  return (
    <Link href={href} className={active ? "nav-item active" : "nav-item"} aria-current={active ? "page" : undefined} title={label} onClick={onNavigate}>
      <Icon size={18} aria-hidden /><span>{label}</span>
    </Link>
  );
}

// Ctrl/Cmd+K page switcher. Native <dialog> gives focus trapping, Esc and the
// backdrop for free.
export function CommandPalette({ open, onClose, items }: { open: boolean; onClose: () => void; items: (NavItem & { group: string })[] }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const q = query.trim().toLowerCase();
  const matches = q ? items.filter((item) => `${item.label} ${item.group} ${item.href}`.toLowerCase().includes(q)) : items;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setQuery("");
      setIndex(0);
      dialog.showModal();
    } else if (!open && dialog.open) dialog.close();
  }, [open]);

  function go(href: string) {
    onClose();
    router.push(href);
  }

  return (
    <dialog
      ref={dialogRef}
      className="command-dialog"
      aria-label={t("ค้นหาหน้า")}
      onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <input
        autoFocus
        value={query}
        placeholder={t("พิมพ์ชื่อหน้า เช่น Alarms, Users…")}
        aria-label={t("ค้นหาหน้า")}
        aria-controls="command-list"
        aria-activedescendant={matches[index] ? `command-${index}` : undefined}
        onChange={(event) => { setQuery(event.target.value); setIndex(0); }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") { event.preventDefault(); setIndex((index + 1) % Math.max(matches.length, 1)); }
          if (event.key === "ArrowUp") { event.preventDefault(); setIndex((index - 1 + matches.length) % Math.max(matches.length, 1)); }
          if (event.key === "Enter" && matches[index]) go(matches[index].href);
        }}
      />
      {matches.length === 0 ? (
        <p className="command-empty">{t("ไม่พบหน้าที่ตรงกับ “")}{query}”</p>
      ) : (
        <ul id="command-list" className="command-list" role="listbox">
          {matches.map((item, i) => (
            <li key={item.href} id={`command-${i}`} role="option" aria-selected={i === index} className="nav-item" onMouseEnter={() => setIndex(i)} onClick={() => go(item.href)}>
              <item.icon size={18} aria-hidden /><span>{item.label}</span><small>{item.group}</small>
            </li>
          ))}
        </ul>
      )}
    </dialog>
  );
}
