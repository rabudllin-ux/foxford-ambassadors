import React from "react";
import { AlertCircle, CheckCircle2, Clock3, PackageCheck, Truck, XCircle } from "lucide-react";

const statuses = {
  approved: ["Принято", "green", CheckCircle2],
  pending: ["На проверке", "yellow", Clock3],
  rejected: ["Нужно уточнить", "red", AlertCircle],
  reserved: ["Обмен оформлен", "yellow", Clock3],
  processing: ["Готовим подарок", "purple", Truck],
  delivered: ["Подарок выдан", "green", PackageCheck],
  cancelled: ["Обмен отменён", "red", XCircle],
} as const;

export function StatusBadge({ status, order = false }: { status: string; order?: boolean }) {
  const item = statuses[(order && status === "pending" ? "reserved" : status) as keyof typeof statuses];
  if (!item) return null;
  const [label, tone, Icon] = item;
  return <span className={"badge status-badge " + tone}><Icon size={16} aria-hidden="true" />{label}</span>;
}
