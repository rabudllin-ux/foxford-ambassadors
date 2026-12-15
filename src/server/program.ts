import { viewBonus } from "./domain.ts";

export const auditActions = {
  approve: ["review", "Решение принято"],
  reject: ["review", "Запрошено уточнение"],
  views: ["review", "Просмотры учтены"],
  reach_bonus: ["review", "Охваты проверены"],
  mission_update: ["missions", "Миссия сохранена"],
  mission_archive: ["missions", "Миссия завершена"],
  product_update: ["market", "Карточка подарка сохранена"],
  redeem: ["market", "Обмен оформлен"],
  cancel_order: ["market", "Обмен отменён"],
  order_update: ["market", "Статус обмена изменён"],
  spin: ["points", "Колесо прокручено"],
  adjust: ["points", "Баланс изменён"],
  wallet_merge: ["points", "Бонусы перенесены в общий баланс"],
  reset: ["points", "Баллы обнулены"],
  reset_schedule: ["points", "Обнуление запланировано"],
  reset_cancel: ["points", "Обнуление отменено"],
  track_change: ["access", "Трек участника изменён"],
  role_change: ["access", "Права доступа изменены"],
  settings_update: ["settings", "Правила сохранены"],
  template_update: ["messages", "Шаблон уведомления сохранён"],
  broadcast: ["messages", "Рассылка поставлена в очередь"],
} as const;

export const auditCategories = [
  ["review", "Проверка решений"], ["missions", "Миссии"], ["market", "Подарки и обмены"],
  ["points", "Баллы и колесо"], ["access", "Участники и доступы"], ["settings", "Правила"],
  ["messages", "Уведомления и рассылки"],
] as const;

export const parentLevelThresholds = [0, 1000, 3000, 5000, 12000];

export function reachBonus(count: number, mission: { bonus1: number; bonus2: number; bonus3: number }) {
  return viewBonus(count, [mission.bonus1, mission.bonus2, mission.bonus3]);
}
