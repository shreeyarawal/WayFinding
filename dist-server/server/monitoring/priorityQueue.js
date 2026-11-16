/**
 * Binary Min-Heap Priority Queue for scheduled monitoring tasks
 * Time Complexity:
 * - peek(): O(1)
 * - push(): O(log n)
 * - pop(): O(log n)
 * - size: O(1)
 */
export class PriorityQueue {
    heap = [];
    taskIndexMap = new Map();
    size() {
        return this.heap.length;
    }
    isEmpty() {
        return this.heap.length === 0;
    }
    /**
     * O(1) inspection of the next earliest task
     */
    peek() {
        return this.heap[0];
    }
    /**
     * O(log n) insertion into min-heap
     */
    push(task) {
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
    pop() {
        if (this.isEmpty())
            return undefined;
        const min = this.heap[0];
        this.taskIndexMap.delete(min.id);
        const last = this.heap.pop();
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
    remove(id) {
        const index = this.taskIndexMap.get(id);
        if (index === undefined)
            return false;
        this.taskIndexMap.delete(id);
        const last = this.heap.pop();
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
    popDue(targetTime) {
        const due = [];
        while (!this.isEmpty() && this.heap[0].triggerTime <= targetTime) {
            due.push(this.pop());
        }
        return due;
    }
    bubbleUp(index) {
        while (index > 0) {
            const parentIndex = Math.floor((index - 1) / 2);
            if (this.heap[index].triggerTime >= this.heap[parentIndex].triggerTime) {
                break;
            }
            this.swap(index, parentIndex);
            index = parentIndex;
        }
    }
    bubbleDown(index) {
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
            if (smallest === index)
                break;
            this.swap(index, smallest);
            index = smallest;
        }
    }
    swap(i, j) {
        const temp = this.heap[i];
        this.heap[i] = this.heap[j];
        this.heap[j] = temp;
        this.taskIndexMap.set(this.heap[i].id, i);
        this.taskIndexMap.set(this.heap[j].id, j);
    }
}
