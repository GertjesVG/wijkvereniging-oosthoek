// Eén herkenbaar icoon per menu-onderdeel en evenement (lucide-react), overal hetzelfde: menu, dashboard en paginakop.
import { Award, ChartColumn, Dices, Egg, Gift, Globe, LayoutDashboard, Mail, PartyPopper, Settings, Store, Users, type LucideIcon } from "lucide-react";
import type { EventKey, Section } from "./navigatie";

export const SECTION_ICONS: Record<Section, LucideIcon> = {
  overzicht: LayoutDashboard,
  sinterklaas: Gift,
  garage: Store,
  paasfeest: Egg,
  wijkfeest: PartyPopper,
  jubilarissen: Award,
  activiteiten: Dices,
  communicatie: Mail,
  website: Globe,
  statistieken: ChartColumn,
  gebruikers: Users,
  instellingen: Settings,
};

export function SectionIcon({ section, size = 18 }: { section: Section; size?: number }) {
  const Icon = SECTION_ICONS[section];
  return <Icon size={size} aria-hidden="true" />;
}

export const EventIcon = ({ event, size }: { event: EventKey; size?: number }) => <SectionIcon section={event} size={size} />;
