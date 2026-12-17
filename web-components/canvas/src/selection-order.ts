export interface SelectionOrderState {
  readonly selected: boolean;
  readonly rank: number | null;
}

const NOT_SELECTED: SelectionOrderState = { selected: false, rank: null };

export class SelectionOrderTracker<T extends { id: number }> {
  private readonly ranks = new Map<number, number>();

  private readonly states = new Map<number, SelectionOrderState>();

  private nextRank = 0;

  update(items: readonly T[], isSelected: (item: T) => boolean): readonly T[] {
    this.prune(items);
    this.observe(items, isSelected);
    return this.sort(items);
  }

  observe(items: readonly T[], isSelected: (item: T) => boolean): boolean {
    const newlySelected: number[] = [];
    let orderChanged = false;

    for (const item of items) {
      const selected = isSelected(item);
      const previousState = this.states.get(item.id) ?? NOT_SELECTED;
      if (selected) {
        if (!previousState.selected || previousState.rank === null) {
          newlySelected.push(item.id);
        }
      } else {
        if (previousState.selected) {
          this.ranks.delete(item.id);
          orderChanged = true;
        }
        this.states.set(item.id, NOT_SELECTED);
      }
    }

    newlySelected.sort(compareIds);
    for (const id of newlySelected) {
      const rank = this.nextRank++;
      this.ranks.set(id, rank);
      this.states.set(id, { selected: true, rank });
      orderChanged = true;
    }
    return orderChanged;
  }

  prune(items: readonly { id: number }[]): boolean {
    const currentIds = new Set<number>();
    for (const item of items) currentIds.add(item.id);
    let removed = false;
    for (const id of this.states.keys()) {
      if (!currentIds.has(id)) {
        this.states.delete(id);
        removed = true;
      }
    }
    for (const id of this.ranks.keys()) {
      if (!currentIds.has(id)) {
        this.ranks.delete(id);
        removed = true;
      }
    }
    return removed;
  }

  sort(items: readonly T[]): readonly T[] {
    return items.slice().sort((first, second) => {
      const firstState = this.states.get(first.id) ?? NOT_SELECTED;
      const secondState = this.states.get(second.id) ?? NOT_SELECTED;
      if (firstState.selected !== secondState.selected) return firstState.selected ? 1 : -1;
      if (!firstState.selected) return compareIds(first.id, second.id);
      return firstState.rank! - secondState.rank! || compareIds(first.id, second.id);
    });
  }

  getState(id: number): SelectionOrderState {
    return this.states.get(id) ?? NOT_SELECTED;
  }

  reset(): void {
    this.ranks.clear();
    this.states.clear();
    this.nextRank = 0;
  }
}

function compareIds(first: number, second: number): number {
  return first < second ? -1 : first > second ? 1 : 0;
}
