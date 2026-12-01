// Fixture file for Bookmark Hub tests. Line numbers matter: tests bookmark lines by number.
import { helper } from './util';

export interface Order {
  id: number;
  total: number;
}

export function activate(): void {
  console.log('start');
}

export function sum(orders: Order[]): number {
  let total = 0;
  for (const order of orders) {
    total += order.total;
  }
  return total;
}

export function max(orders: Order[]): number {
  let best = 0;
  for (const order of orders) {
    if (order.total > best) {
      best = order.total;
    }
  }
  return best;
}

export function describe(order: Order): string {
  return `#${order.id}: ${order.total}`;
}

export function run(): void {
  activate();
  helper();
}

export function deactivate(): void {
  console.log('stop');
}
