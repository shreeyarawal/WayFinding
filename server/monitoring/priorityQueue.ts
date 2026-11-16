/**
 * Binary Min-Heap Priority Queue for scheduled monitoring tasks
 * Time Complexity:
 * - peek(): O(1)
 * - push(): O(log n)
 * - pop(): O(log n)
 * - size: O(1)
 */

export interface ScheduledTask<T> {
  id: string;
  triggerTime: number; // Unix epoch ms
  data: T;
}

export class PriorityQueue<T> {
  private heap: ScheduledTask<T>[] = [];
  private taskIndexMap: Map<string, number> = new Map();

  public size(): number {
    return this.heap.length;
  }

  public isEmpty(): boolean {
    return this.heap.length === 0;
  }

  /**
   * O(1) inspection of the next earliest task
   */
  public peek(): ScheduledTask<T> | undefined {
    return this.heap[0];
  }

  /**
   * O(log n) insertion into min-heap
   */
  public push(task: ScheduledTask<T>): void {
    // If task id already exists, update it
    if (this.taskIndexMap.has(task.id)) {
      this.remove(task.id);
    }

    this.heap.push(task);
    const index = this.heap.length - 1;
    this.taskIndexMap.set(task.id, index);
    this.bubbleUp(index);
  }

  /**
   * O(log n) removal of the earliest task
   */
  public pop(): ScheduledTask<T> | undefined {
    if (this.isEmpty()) return undefined;

    const min = this.heap[0];
    this.taskIndexMap.delete(min.id);

    const last = this.heap.pop()!;
    if (this.heap.length > 0) {
      this.heap[0] = last;
      this.taskIndexMap.set(last.id, 0);
      this.bubbleDown(0);
    }

    return min;
  }

  /**
   * O(log n) removal of a specific task by id
   */
  public remove(id: string): boolean {
    const index = this.taskIndexMap.get(id);
    if (index === undefined) return false;

    this.taskIndexMap.delete(id);
    const last = this.heap.pop()!;

    if (index < this.heap.length) {
      this.heap[index] = last;
      this.taskIndexMap.set(last.id, index);
      this.bubbleUp(index);
      this.bubbleDown(index);
    }

    return true;
  }

  /**
   * Returns all tasks due on or before targetTime (without removing future ones)
   */
  public popDue(targetTime: number): ScheduledTask<T>[] {
    const due: ScheduledTask<T>[] = [];
    while (!this.isEmpty() && this.heap[0].triggerTime <= targetTime) {
      due.push(this.pop()!);
    }
    return due;
  }

  private bubbleUp(index: number): void {
    while (index > 0) {
      const parentIndex = Math.floor((index - 1) / 2);
      if (this.heap[index].triggerTime >= this.heap[parentIndex].triggerTime) {
        break;
      }
      this.swap(index, parentIndex);
      index = parentIndex;
    }
  }

  private bubbleDown(index: number): void {
    const length = this.heap.length;
    while (true) {
      let smallest = index;
      const leftChild = 2 * index + 1;
      const rightChild = 2 * index + 2;

      if (leftChild < length && this.heap[leftChild].triggerTime < this.heap[smallest].triggerTime) {
        smallest = leftChild;
      }
      if (rightChild < length && this.heap[rightChild].triggerTime < this.heap[smallest].triggerTime) {
        smallest = rightChild;
      }

      if (smallest === index) break;

      this.swap(index, smallest);
      index = smallest;
    }
  }

  private swap(i: number, j: number): void {
    const temp = this.heap[i];
    this.heap[i] = this.heap[j];
    this.heap[j] = temp;

    this.taskIndexMap.set(this.heap[i].id, i);
    this.taskIndexMap.set(this.heap[j].id, j);
  }
}
