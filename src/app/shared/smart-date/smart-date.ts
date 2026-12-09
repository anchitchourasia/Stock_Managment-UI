import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

export interface DateRangeValue {
  from: string;
  to: string;
}

type PresetKey = 'today' | '7d' | '30d' | 'all' | 'custom';

@Component({
  selector: 'app-smart-date',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './smart-date.html',
  styleUrl: './smart-date.css'
})
export class SmartDate {
  @Input() from = '';
  @Input() to = '';
  @Output() rangeChange = new EventEmitter<DateRangeValue>();

  activePreset = signal<PresetKey>('30d');

  selectPreset(preset: PresetKey) {
    this.activePreset.set(preset);
    if (preset === 'custom') return;

    const today = new Date();
    const toStr = today.toISOString().slice(0, 10);

    if (preset === 'all') {
      this.emitRange('', '');
      return;
    }

    if (preset === 'today') {
      this.emitRange(toStr, toStr);
      return;
    }

    const days = preset === '7d' ? 6 : 29;
    const fromDate = new Date(today);
    fromDate.setDate(today.getDate() - days);
    this.emitRange(fromDate.toISOString().slice(0, 10), toStr);
  }

  onCustomFrom(value: string) {
    this.activePreset.set('custom');
    this.emitRange(value, this.to);
  }

  onCustomTo(value: string) {
    this.activePreset.set('custom');
    this.emitRange(this.from, value);
  }

  private emitRange(from: string, to: string) {
    this.from = from;
    this.to = to;
    this.rangeChange.emit({ from, to });
  }
}
