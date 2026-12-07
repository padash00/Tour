"use client";

import { X } from "lucide-react";
import {
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";

type TriggerProps = {
  id?: string;
  onClick?: (e: ReactMouseEvent<HTMLElement>) => void;
  onKeyDown?: (e: ReactKeyboardEvent<HTMLElement>) => void;
  "aria-haspopup"?: "menu";
  "aria-expanded"?: boolean;
  "aria-controls"?: string;
};
import { createPortal } from "react-dom";
import { Button, IconButton } from "./button";
import { cn } from "./cn";
import { useT } from "@/lib/i18n/client";
import { tr } from "@/lib/i18n/core";

/*
 * Всплывающие слои F16 DS — одна основа:
 *   Dialog  — короткий вопрос или форма по центру (на телефоне снизу)
 *   Sheet   — панель сбоку (настройки, приглашение); на телефоне — снизу на всю высоту
 *   ConfirmDialog — подтверждение необратимого: «Забанить Mirage?»
 *   Menu    — выпадающее меню действий «⋯»; опасные пункты отделены
 *   Tooltip — только пояснение. Критичные инструкции в тултип не прятать
 * Все: портал в body, затемнение, Esc, ловушка фокуса, возврат фокуса, блок прокрутки, тень только здесь.
 */

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Фокус внутри слоя, Esc закрывает, после закрытия фокус возвращается туда, откуда открыли */
export function useModal(open: boolean, onClose: () => void) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close.current();
      }
      if (e.key === "Tab" && panel.current) {
        const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const auto = panel.current?.querySelector<HTMLElement>("[data-autofocus]") ?? panel.current?.querySelector<HTMLElement>(FOCUSABLE);
    auto?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      back?.focus?.();
    };
  }, [open]);
  return panel;
}

export function ModalLayer({ children, onClose, align }: { children: ReactNode; onClose: () => void; align: "center" | "right" | "top" }) {
  return createPortal(
    <div
      className={cn(
        "fixed inset-0 z-[100] flex",
        align === "center" && "items-end justify-center sm:items-center sm:p-4",
        align === "right" && "items-end justify-center sm:items-stretch sm:justify-end",
        align === "top" && "items-start justify-center px-3 pt-3 sm:px-4 sm:pt-[12vh]",
      )}
    >
      <div className="absolute inset-0 bg-overlay backdrop-blur-[4px] animate-[fade_var(--dur-modal)_ease-out]" onClick={onClose} aria-hidden />
      {children}
    </div>,
    document.body,
  );
}

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  dismissible = true,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "wide" | "xl";
  /** false для обязательного действия: нет ложного крестика/закрытия по Esc или backdrop */
  dismissible?: boolean;
}) {
  const blockedClose = useCallback(() => {}, []);
  const close = dismissible ? onClose : blockedClose;
  const panel = useModal(open, close);
  const titleId = useId();
  const descriptionId = useId();
  const t = useT();
  if (!open || typeof document === "undefined") return null;
  const max = { sm: "sm:max-w-[400px]", md: "sm:max-w-[480px]", lg: "sm:max-w-[640px]", wide: "sm:max-w-[900px]", xl: "sm:max-w-[1180px]" }[size];
  return (
    <ModalLayer onClose={close} align="center">
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        className={cn(
          "ds-dialog relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-feature border border-line bg-elevated shadow-[var(--shadow-pop)] sm:rounded-feature",
          "animate-[pop_var(--dur-modal)_cubic-bezier(.2,.8,.2,1)]",
          max,
        )}
      >
        <div className="flex items-start gap-4 px-5 pt-5 sm:px-6 sm:pt-6">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-title text-fg">
              {title}
            </h2>
            {description && <p id={descriptionId} className="mt-1.5 text-[14px] leading-relaxed text-fg-2">{description}</p>}
          </div>
          {dismissible && (
            <IconButton label={t("Закрыть")} size="sm" onClick={onClose} className="-mr-1.5 -mt-1">
              <X />
            </IconButton>
          )}
        </div>
        {children && <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-5 sm:px-6">{children}</div>}
        {footer && <div className="flex flex-col-reverse gap-2 border-t border-line-subtle px-5 py-4 sm:flex-row sm:justify-end sm:px-6">{footer}</div>}
        {!children && !footer && <div className="pb-5" />}
      </div>
    </ModalLayer>
  );
}

/** Боковая панель: настройки, приглашение, фильтры. На телефоне — снизу почти на весь экран */
export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 600,
  nav,
  center,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  /** внутренняя навигация по разделам (вкладки сверху) */
  nav?: ReactNode;
  /** окно по центру экрана (большие настройки), а не панель справа */
  center?: boolean;
}) {
  const panel = useModal(open, onClose);
  const titleId = useId();
  const descriptionId = useId();
  const t = useT();
  if (!open || typeof document === "undefined") return null;
  return (
    <ModalLayer onClose={onClose} align={center ? "center" : "right"}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        style={{ "--sheet-w": `${width}px` } as React.CSSProperties}
        className={cn(
          "ds-dialog relative flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-feature border border-line bg-elevated shadow-[var(--shadow-pop)]",
          center
            ? "sm:max-h-[88dvh] sm:w-[var(--sheet-w)] sm:max-w-[calc(100vw-48px)] sm:rounded-feature animate-[pop_var(--dur-modal)_cubic-bezier(.2,.8,.2,1)]"
            : "sm:h-full sm:max-h-none sm:w-[var(--sheet-w)] sm:max-w-[calc(100vw-48px)] sm:rounded-none sm:rounded-l-feature sm:border-y-0 sm:border-r-0 animate-[sheet-in-y_var(--dur-modal)_cubic-bezier(.2,.8,.2,1)] sm:animate-[sheet-in-x_var(--dur-modal)_cubic-bezier(.2,.8,.2,1)]",
        )}
      >
        <div className="flex items-start gap-4 border-b border-line-subtle px-5 py-4 sm:px-6">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-title text-fg">
              {title}
            </h2>
            {description && <p id={descriptionId} className="mt-1 text-meta text-fg-3">{description}</p>}
          </div>
          <IconButton label={t("Закрыть")} size="sm" onClick={onClose} className="-mr-1.5">
            <X />
          </IconButton>
        </div>
        {nav && <div className="border-b border-line-subtle px-5 sm:px-6">{nav}</div>}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
        {footer && <div className="border-t border-line-subtle px-5 py-4 sm:px-6">{footer}</div>}
      </div>
    </ModalLayer>
  );
}

/** Подтверждение необратимого действия. Кнопка подтверждения называет действие: «Забанить Mirage» */
export function ConfirmDialog({
  open,
  onCancel,
  onConfirm,
  title,
  description,
  confirmLabel,
  danger,
  loading,
}: {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  loading?: boolean;
}) {
  const t = useT();
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      size="sm"
      title={title}
      description={description ?? t("Это действие нельзя отменить.")}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            {t("Отмена")}
          </Button>
          <Button variant={danger ? "danger" : "primary"} onClick={onConfirm} loading={loading} data-autofocus>
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}

type ConfirmAsk = { title: ReactNode; description?: ReactNode; confirmLabel: string; danger?: boolean };

/**
 * Подтверждение вместо браузерного window.confirm: окно в стиле сайта.
 * const [ask, confirmNode] = useConfirm(); … if (!(await ask({ title, confirmLabel }))) return; … {confirmNode} в разметке.
 */
export function useConfirm() {
  const [state, setState] = useState<(ConfirmAsk & { resolve: (ok: boolean) => void }) | null>(null);
  const ask = useCallback((o: ConfirmAsk) => new Promise<boolean>((resolve) => setState({ ...o, resolve })), []);
  const close = (ok: boolean) => {
    state?.resolve(ok);
    setState(null);
  };
  const node = (
    <ConfirmDialog
      open={!!state}
      title={state?.title ?? ""}
      description={state?.description ?? <></>}
      confirmLabel={state?.confirmLabel ?? ""}
      danger={state?.danger}
      onCancel={() => close(false)}
      onConfirm={() => close(true)}
    />
  );
  return [ask, node] as const;
}

// ───────────────────────── меню

type MenuCtx = { close: () => void };
const MenuContext = createContext<MenuCtx>({ close: () => {} });

/**
 * Меню действий. trigger — элемент-кнопка (получит aria-атрибуты через обёртку).
 * Клавиатура: Enter/Space/↓ открывают, ↑/↓ — по пунктам, Esc закрывает и возвращает фокус.
 */
export function Menu({
  trigger,
  children,
  align = "end",
  label = tr("Действия"),
}: {
  /** один интерактивный элемент (кнопка): ARIA-атрибуты и обработчики ставятся прямо на него */
  trigger: ReactElement<TriggerProps>;
  children: ReactNode;
  align?: "start" | "end";
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const triggerId = `${id}-trigger`;
  const close = useCallback(() => setOpen(false), []);
  const t = useT();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => root.current && !root.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        document.getElementById(triggerId)?.focus();
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const items = [...(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
        const i = items.indexOf(document.activeElement as HTMLElement);
        const next = e.key === "ArrowDown" ? items[(i + 1) % items.length] : items[(i - 1 + items.length) % items.length];
        next?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    list.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, triggerId]);

  // внизу экрана меню раскрывается вверх, а не уезжает за край; не влезает никуда — прокручивается.
  // Стили ставим прямо на узел до отрисовки: список создаётся заново при каждом открытии.
  useLayoutEffect(() => {
    const el = list.current;
    const anchor = root.current;
    if (!open || !el || !anchor) return;
    const GAP = 8;
    const EDGE = 12;
    const rect = anchor.getBoundingClientRect();
    // сверху место занято закреплённой шапкой сайта
    const top = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
    const below = window.innerHeight - rect.bottom - GAP - EDGE;
    const above = rect.top - Math.max(0, top) - GAP - EDGE;
    const up = el.offsetHeight > below && above > below;
    if (up) {
      el.style.top = "auto";
      el.style.bottom = "100%";
      el.style.marginTop = "0";
      el.style.marginBottom = `${GAP}px`;
    }
    const room = Math.max(160, up ? above : below);
    if (el.offsetHeight > room) {
      el.style.maxHeight = `${room}px`;
      el.style.overflowY = "auto";
    }
  }, [open]);

  // состояние меню — на самой кнопке, которую получает фокус и читает скринридер
  const own = trigger.props;
  const triggerEl = cloneElement(trigger, {
    id: own.id ?? triggerId,
    "aria-haspopup": "menu",
    "aria-expanded": open,
    "aria-controls": open ? id : undefined,
    onClick: (e: ReactMouseEvent<HTMLElement>) => {
      own.onClick?.(e);
      if (!e.defaultPrevented) setOpen((x) => !x);
    },
    onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
      own.onKeyDown?.(e);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setOpen(true);
      }
    },
  });

  return (
    <div ref={root} className="relative inline-flex">
      {triggerEl}
      {open && (
        <div
          ref={list}
          id={id}
          role="menu"
          aria-label={t(label)}
          className={cn(
            "absolute top-full z-50 mt-2 min-w-56 overflow-hidden rounded-popover bg-elevated p-1.5 shadow-[var(--shadow-pop)]",
            "animate-[menu-in_var(--dur-pop)_ease-out]",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          <MenuContext.Provider value={{ close }}>{children}</MenuContext.Provider>
        </div>
      )}
    </div>
  );
}

/** Пункт меню. hint — короткое пояснение второй строкой, badge — счётчик справа */
export function MenuItem({ children, onSelect, danger, icon, disabled, hint, badge }: { children: ReactNode; onSelect: () => void; danger?: boolean; icon?: ReactNode; disabled?: boolean; hint?: ReactNode; badge?: ReactNode }) {
  const { close } = useContext(MenuContext);
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={() => {
        close();
        onSelect();
      }}
      className={cn(
        "flex w-full items-center gap-3 rounded-control px-2.5 py-2 text-left outline-none transition-colors disabled:opacity-45",
        danger ? "text-danger hover:bg-danger-dim focus-visible:bg-danger-dim" : "text-fg hover:bg-ink/[0.05] focus-visible:bg-ink/[0.07]",
        // пункт с подписью — отдельная плитка со своей кромкой, чтобы пункты не сливались с фоном меню
        !!hint && !danger && "mt-1 border border-line-subtle bg-ink/[0.045] first:mt-0 hover:border-line-strong hover:bg-ink/[0.09] focus-visible:border-line-strong",
      )}
    >
      {icon && (
        <span className={cn("grid size-9 shrink-0 place-items-center rounded-control [&>svg]:size-[18px]", danger ? "bg-danger-dim text-danger" : hint ? "bg-surface-3 text-fg shadow-[inset_0_0_0_1px_var(--color-line)]" : "bg-ink/[0.05] text-fg-2")}>{icon}</span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold leading-tight">{children}</span>
        {hint && <span className="mt-0.5 block truncate text-[12.5px] leading-snug text-fg-3">{hint}</span>}
      </span>
      {badge}
    </button>
  );
}

/** Разделитель: отделяет опасные пункты («Покинуть», «Удалить») от обычных */
export function MenuSeparator() {
  return <div role="separator" className="mx-2 my-1.5 h-px bg-line-subtle" />;
}

// ───────────────────────── тултип

/** Пояснение при наведении и фокусе. Только дополнительное — не прятать сюда обязательные инструкции */
export function Tooltip({ text, children, side = "top" }: { text: ReactNode; children: ReactElement<{ "aria-describedby"?: string }>; side?: "top" | "bottom" }) {
  const id = useId();
  // описание привязано к самому интерактивному элементу — его читают при фокусе
  const own = children.props["aria-describedby"];
  const child = isValidElement(children) ? cloneElement(children, { "aria-describedby": own ? `${own} ${id}` : id }) : children;
  return (
    <span className="group/tip relative inline-flex">
      {child}
      <span
        id={id}
        role="tooltip"
        className={cn(
          "pointer-events-none absolute left-1/2 z-50 w-max max-w-64 -translate-x-1/2 rounded-chip border border-line bg-surface-4 px-2.5 py-1.5 text-meta text-fg-2 opacity-0 shadow-[var(--shadow-pop)]",
          "transition-opacity duration-[var(--dur-pop)] group-hover/tip:opacity-100 group-focus-within/tip:opacity-100",
          side === "top" ? "bottom-full mb-2" : "top-full mt-2",
        )}
      >
        {text}
      </span>
    </span>
  );
}
