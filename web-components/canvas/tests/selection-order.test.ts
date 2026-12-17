import { describe, expect, it, vi } from "vitest";
import { SelectionOrderTracker } from "../src/selection-order";

type Item = { id: number; index: number };

describe("SelectionOrderTracker", () => {
  it("orders unselected IDs first and selected items by selection recency", () => {
    const tracker = new SelectionOrderTracker<Item>();
    const items = [{ id: 8, index: 0 }, { id: 1, index: 1 }, { id: 4, index: 2 }, { id: 9, index: 3 }];
    const selected = new Set<number>();
    const order = () => tracker.update(items, (item) => selected.has(item.id)).map((item) => item.id);

    expect(order()).toEqual([1, 4, 8, 9]);
    selected.add(4);
    expect(order()).toEqual([1, 8, 9, 4]);
    selected.add(8);
    expect(order()).toEqual([1, 9, 4, 8]);
  });

  it("breaks simultaneous selection ties by ascending ID without mutating input items", () => {
    const tracker = new SelectionOrderTracker<Item>();
    const items = [{ id: 8, index: 0 }, { id: 3, index: 1 }];

    const ordered = tracker.update(items, () => true);

    expect(ordered.map((item) => item.id)).toEqual([3, 8]);
    expect(tracker.getState(3).rank).toBeLessThan(tracker.getState(8).rank!);
    expect(items.map((item) => item.id)).toEqual([8, 3]);
    expect(items.map((item) => item.index)).toEqual([0, 1]);
  });

  it("assigns a new rank after deselection and removes state for deleted IDs", () => {
    const tracker = new SelectionOrderTracker<Item>();
    const first = { id: 1, index: 0 };
    const second = { id: 2, index: 1 };
    const selected = new Set([1]);

    tracker.update([first, second], (item) => selected.has(item.id));
    const firstRank = tracker.getState(1).rank!;
    selected.delete(1);
    tracker.update([first, second], (item) => selected.has(item.id));

    expect(tracker.getState(1)).toEqual({ selected: false, rank: null });
    selected.add(1);
    tracker.update([first, second], (item) => selected.has(item.id));
    expect(tracker.getState(1).rank).toBeGreaterThan(firstRank);

    tracker.update([second], () => false);
    expect(tracker.getState(1)).toEqual({ selected: false, rank: null });
  });

  it("evaluates each item's selection predicate once per update", () => {
    const tracker = new SelectionOrderTracker<Item>();
    const items = [{ id: 1, index: 0 }, { id: 2, index: 1 }];
    const isSelected = vi.fn(() => false);

    tracker.update(items, isSelected);

    expect(isSelected).toHaveBeenCalledTimes(2);
  });

  it("observes only supplied visible items without pruning unseen IDs", () => {
    const tracker = new SelectionOrderTracker<Item>();
    const items = [{ id: 1, index: 0 }, { id: 2, index: 1 }, { id: 3, index: 2 }];
    tracker.update(items, () => false);

    tracker.observe([items[1]], () => true);
    tracker.observe([items[0]], () => true);

    expect(tracker.sort(items).map((item) => item.id)).toEqual([3, 2, 1]);
    expect(tracker.getState(2).rank).toBe(0);
    expect(tracker.getState(3)).toEqual({ selected: false, rank: null });
  });

  it("prunes state only when graph data no longer contains an ID", () => {
    const tracker = new SelectionOrderTracker<Item>();
    const first = { id: 1, index: 0 };
    const second = { id: 2, index: 1 };
    tracker.observe([second], () => true);

    tracker.prune([first]);

    expect(tracker.getState(2)).toEqual({ selected: false, rank: null });
  });
});
