import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  Target,
  Contact2,
  Building2,
  Kanban,
  Package,
  CalendarDays,
  FileText,
  Receipt,
  CreditCard,
  AlertOctagon,
  BarChart3,
  Settings,
  X,
} from 'lucide-react';
import { useActions } from '../../hooks/useActions';
import { resolveAssetUrl } from '../../utils/branding';
import { BrandLogo } from '../ui/BrandLogo';

interface SidebarProps {
  collapsed: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

interface HoveredTooltipState {
  label: string;
  badge?: number;
  top: number;
  left: number;
}

export function Sidebar({ collapsed, mobileOpen, onCloseMobile }: SidebarProps) {
  const { lateCount } = useActions();
  const [hoveredTooltip, setHoveredTooltip] = useState<HoveredTooltipState | null>(null);

  const navItems = [
    { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/prospects', label: 'Prospects', icon: Target, end: false },
    { to: '/contacts', label: 'Contacts', icon: Contact2, end: false },
    { to: '/companies', label: 'Entreprises', icon: Building2, end: false },
    { to: '/pipeline', label: 'Pipeline', icon: Kanban, end: false },
    { to: '/products', label: 'Produits & Services', icon: Package, end: false },
    {
      to: '/agenda',
      label: 'Agenda',
      icon: CalendarDays,
      badge: lateCount > 0 ? lateCount : undefined,
      end: false,
    },
    { to: '/quotes', label: 'Devis', icon: FileText, end: false },
    { to: '/invoices', label: 'Factures', icon: Receipt, end: false },
    { to: '/payments', label: 'Paiements', icon: CreditCard, end: false },
    { to: '/complaints', label: 'Réclamations', icon: AlertOctagon, end: false },
    { to: '/reports', label: 'Rapports', icon: BarChart3, end: false },
    { to: '/settings', label: 'Paramètres', icon: Settings, end: false },
  ];

  const renderContent = (isCollapsed: boolean) => (
    <div
      className={`flex h-full flex-col bg-[#19283E] text-[#E1E4EA] shrink-0 border-r border-white/10 transition-[width] duration-200 ease-out ${
        isCollapsed ? 'w-20' : 'w-64'
      }`}
    >
      <div
        className={`flex items-center h-20 border-b border-white/10 ${
          isCollapsed ? 'justify-center px-3' : 'justify-between px-5'
        }`}
      >
        <NavLink
          to="/"
          onClick={onCloseMobile}
          aria-label="Accueil Arena Group CRM"
          title={isCollapsed ? 'Arena Group CRM' : undefined}
          className={`flex items-center py-2 min-w-0 ${isCollapsed ? 'justify-center' : ''}`}
        >
          {isCollapsed ? (
            <img
              src={resolveAssetUrl('assets/aistudio/Monogramme_Arena_Dor__204b02cc.png')}
              alt="Monogramme Arena Group"
              referrerPolicy="no-referrer"
              className="h-9 w-9 object-contain invert hue-rotate-180 mix-blend-screen"
            />
          ) : (
            <BrandLogo
              entityId="group"
              variant="dark"
              alt="Logo Arena Group"
              className="w-[164px] h-11 justify-start"
              imgClassName="h-full w-auto max-w-full object-contain object-left"
            />
          )}
        </NavLink>
        {!isCollapsed && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Fermer le menu latéral"
            className="lg:hidden rounded-lg p-1.5 text-[#E1E4EA]/70 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <nav
        aria-label="Navigation principale"
        onScroll={() => {
          if (hoveredTooltip) setHoveredTooltip(null);
        }}
        className="flex-1 px-3 py-4 space-y-1 overflow-y-auto"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const ariaLabel =
            item.badge !== undefined ? `${item.label} (${item.badge} en retard)` : item.label;

          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={onCloseMobile}
              aria-label={isCollapsed ? ariaLabel : undefined}
              title={isCollapsed ? item.label : undefined}
              onMouseEnter={(e) => {
                if (!isCollapsed) return;
                const rect = e.currentTarget.getBoundingClientRect();
                setHoveredTooltip({
                  label: item.label,
                  badge: item.badge,
                  top: rect.top + rect.height / 2,
                  left: rect.right + 12,
                });
              }}
              onMouseLeave={() => {
                if (hoveredTooltip) setHoveredTooltip(null);
              }}
              onFocus={(e) => {
                if (!isCollapsed) return;
                const rect = e.currentTarget.getBoundingClientRect();
                setHoveredTooltip({
                  label: item.label,
                  badge: item.badge,
                  top: rect.top + rect.height / 2,
                  left: rect.right + 12,
                });
              }}
              onBlur={() => {
                if (hoveredTooltip) setHoveredTooltip(null);
              }}
              className={({ isActive }) =>
                `relative flex items-center rounded-lg text-sm transition-colors whitespace-nowrap ${
                  isCollapsed ? 'justify-center px-0 py-2.5' : 'justify-between gap-3 px-3 py-2'
                } ${
                  isActive
                    ? 'bg-[#C9A125] text-[#19283E] font-semibold'
                    : 'font-medium text-[#E1E4EA]/85 hover:bg-white/10 hover:text-white'
                }`
              }
            >
              {isCollapsed ? (
                <>
                  <Icon className="h-5 w-5 shrink-0" />
                  {item.badge !== undefined && (
                    <span
                      aria-hidden="true"
                      className="tabular-nums absolute top-1 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[#7A1F2B] text-white text-[10px] font-bold leading-4 text-center border border-[#19283E]"
                    >
                      {item.badge}
                    </span>
                  )}
                </>
              ) : (
                <>
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      aria-label={`${item.badge} actions en retard`}
                      className="tabular-nums rounded px-1.5 py-0.5 text-xs font-semibold bg-[#7A1F2B] text-white border border-white/15"
                    >
                      {item.badge}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      {!isCollapsed && (
        <div className="px-5 py-3.5 border-t border-white/10 text-xs text-[#E1E4EA]/70">
          <p className="font-medium text-[#DBB361]">Pilotage multi-entités</p>
          <p className="mt-0.5">Un même langage · 4 pôles</p>
        </div>
      )}
    </div>
  );

  return (
    <>
      <aside className="hidden lg:flex lg:shrink-0">{renderContent(collapsed)}</aside>
      {collapsed && hoveredTooltip && (
        <div
          role="tooltip"
          style={{ top: hoveredTooltip.top, left: hoveredTooltip.left }}
          className="fixed z-50 hidden lg:flex -translate-y-1/2 items-center gap-2 rounded-lg border border-[#C9A125]/40 bg-[#121D2E] px-3 py-1.5 text-xs font-medium text-white shadow-lg pointer-events-none whitespace-nowrap"
        >
          <span>{hoveredTooltip.label}</span>
          {hoveredTooltip.badge !== undefined && (
            <span className="tabular-nums rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#7A1F2B] text-white">
              {hoveredTooltip.badge}
            </span>
          )}
        </div>
      )}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#19283E]/70"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-50 flex">{renderContent(false)}</aside>
        </div>
      )}
    </>
  );
}
