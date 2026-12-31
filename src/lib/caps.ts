export type CapRules = { daily: number; bonus: number; attendance: number }; // defaults 1,3 every 7 cumulative incl gaps,5
export type CapBadge = { id: number; name: string; image: string; description: string; earnedAt: string }; // "" if not earned
export type CapShow = {
  eventId: number;
  stop: string;
  title: string;
  date: string;
  place: string;
  image: string;
  bands: string[];
  labelId: number | null;
};
export type CapVariant = { name: string; stock: number }; // remaining, e.g. "标准" or "S"
export type CapProduct = {
  offer: string;
  pickup?: string;
  id: number;
  name: string;
  image: string;
  description: string;
  kind: "ticket" | "physical";
  price: number;
  variants: CapVariant[];
  labelId: number | null;
  label: string;
  show: CapShow | null;
  startsAt: string;
  endsAt: string;
  limit: number;
  active: boolean;
  available: boolean;
  reason: string;
  version: number;
};
export type CapAddress = { name: string; phone: string; address: string };
export type CapOrder = {
  pickup?: string;
  id: number;
  code: string;
  productId: number;
  name: string;
  image: string;
  kind: "ticket" | "physical";
  price: number;
  variant: string;
  show: CapShow | null;
  status: "pending" | "fulfilled" | "shipped" | "refunded" | "completed" | "expired";
  createdAt: string;
  updatedAt: string;
  shipping: CapAddress | null;
  carrier: string;
  tracking: string;
  note: string;
  label: string;
  userId: number;
  userName: string;
};
export type CapEntry = { id: number; createdAt: string; delta: number; balance: number; reason: string };
export type CapAlert = { id: number; productId: number; text: string; createdAt: string; seen: boolean };
export type CapSummary = {
  balance: number;
  signed: boolean;
  days: number;
  rules: CapRules;
  verified: boolean;
  suspended: boolean;
  reminders: boolean;
  unread: number;
};
export type CapShop = CapSummary & { products: CapProduct[]; badges: CapBadge[]; alerts: CapAlert[] };
export type CapAdminOrder = CapOrder;
export type CapUser = {
  userId: number;
  name: string;
  balance: number;
  days: number;
  verified: boolean;
  suspended: boolean;
  lastDay: string;
};
export type CapStats = {
  monthUsers: number;
  monthSigned: number;
  monthConverters: number;
  attended: number;
  dueTickets: number;
  flags: { userId: number; name: string; day: string; attempts: number }[];
  signedToday: number;
  verifiedUsers: number;
  issued: number;
  spent: number;
  outstanding: number;
  redeemed: number;
  users: number;
  tickets: number;
  fulfilled: number;
  daily: { day: string; signed: number; redeemed: number }[];
  byProduct: { name: string; count: number }[];
};
export type CapAdmin = {
  products: CapProduct[];
  shows: CapShow[];
  labels: { id: number; name: string }[];
  badges: CapBadge[];
  stats: CapStats | null;
  rules: CapRules;
};
