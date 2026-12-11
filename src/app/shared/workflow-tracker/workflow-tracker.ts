import { CommonModule, DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export interface TrackerHistoryItem {
  ID: number;
  ACTION: string;
  ACTION_BY: number;
  ACTION_BY_NAME?: string | null;
  ACTION_AT: string;
  REMARK: string | null;
  ISSUE_MODE?: 'fifo' | 'batch' | null;
}

/**
 * Vertical animated workflow timeline displaying each request stage, glowing conduits, and a live supply-truck tracker.
 */
@Component({
  selector: 'app-workflow-tracker',
  standalone: true,
  imports: [CommonModule, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="wt-timeline"
      [class.is-issued]="state().isIssued"
      [class.is-halted]="state().isHalted"
      [class.is-live]="!!state().nextLabel"
    >
      <div class="wt-empty" *ngIf="history().length === 0">No history entries yet.</div>

      <div
        class="wt-step"
        *ngFor="let h of history(); let last = last; let i = index"
        [style.animation-delay.ms]="i * 80"
        [class.is-tracker-here]="last && !state().nextLabel"
      >
        <div class="wt-rail-col" aria-hidden="true">
          <!-- Sonar rings & orbiting particle halo when tracker is parked on terminal node -->
          <ng-container *ngIf="last && !state().nextLabel">
            <span class="wt-sonar r1" [class.issued]="state().isIssued" [class.halted]="state().isHalted"></span>
            <span class="wt-sonar r2" [class.issued]="state().isIssued" [class.halted]="state().isHalted"></span>
            <span class="wt-halo" [class.issued]="state().isIssued" [class.halted]="state().isHalted"><i></i><i></i><i></i><i></i></span>
          </ng-container>

          <div
            class="wt-node"
            [ngClass]="stageClass(h.ACTION)"
            [class.tracker-orb]="last && !state().nextLabel"
          >
            <!-- High-detail animated truck if this terminal step is where tracker ends -->
            <svg
              *ngIf="last && !state().nextLabel; else stepIcon"
              class="wt-truck"
              [class.halted]="state().isHalted"
              viewBox="0 0 32 32"
              fill="none"
            >
              <rect x="3" y="9" width="16" height="12" rx="2.5" fill="currentColor" opacity="0.95" />
              <line x1="6.5" y1="13" x2="15" y2="13" stroke="#ffffff" stroke-width="1.4" stroke-linecap="round" opacity="0.65" />
              <line x1="6.5" y1="16.5" x2="12.5" y2="16.5" stroke="#ffffff" stroke-width="1.4" stroke-linecap="round" opacity="0.5" />
              <path d="M19 12h5.2l3.8 3.8V21h-9v-9z" fill="currentColor" />
              <path d="M21 14h2.8l2.2 2.2H21V14z" fill="#e0f2fe" />
              <circle cx="27.2" cy="18.2" r="1.4" class="wt-lamp" />
              <g class="wt-wheel-g" transform="translate(8.5, 22)">
                <circle cx="0" cy="0" r="3" fill="#0f172a" stroke="#ffffff" stroke-width="1.2" />
                <circle cx="0" cy="0" r="1" fill="#cbd5e1" />
              </g>
              <g class="wt-wheel-g" transform="translate(23.5, 22)">
                <circle cx="0" cy="0" r="3" fill="#0f172a" stroke="#ffffff" stroke-width="1.2" />
                <circle cx="0" cy="0" r="1" fill="#cbd5e1" />
              </g>
            </svg>

            <ng-template #stepIcon>
              <svg *ngIf="stageClass(h.ACTION) === 'submitted'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <path d="M22 2L11 13M22 2L15 22L11 13L2 9L22 2Z" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <svg *ngIf="stageClass(h.ACTION) === 'hod'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" stroke-linecap="round" stroke-linejoin="round" />
                <path d="M9 12l2 2 4-4" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <svg *ngIf="stageClass(h.ACTION) === 'approved'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4">
                <path d="M20 6L9 17L4 12" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <svg *ngIf="stageClass(h.ACTION) === 'partial'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4" stroke-linecap="round" />
              </svg>
              <svg *ngIf="stageClass(h.ACTION) === 'issued'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                <path d="M9 12l2 2 4-4" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <svg *ngIf="stageClass(h.ACTION) === 'rejected'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4">
                <path d="M18 6L6 18M6 6L18 18" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </ng-template>
          </div>

          <!-- Glowing Conduit Connector -->
          <div class="wt-conduit" *ngIf="!last || state().nextLabel">
            <span class="wt-conduit-packet"></span>
          </div>
        </div>

        <div
          class="wt-card"
          [ngClass]="stageClass(h.ACTION)"
          [class.is-glowing]="last && !state().nextLabel"
        >
          <div class="wt-card-head">
            <div class="wt-card-left">
              <span class="wt-badge" [ngClass]="stageClass(h.ACTION)">{{ h.ACTION }}</span>
              <span class="wt-actor">EMP-{{ h.ACTION_BY }}{{ h.ACTION_BY_NAME ? ' · ' + h.ACTION_BY_NAME : '' }}</span>
              
              
            </div>
            <span class="wt-time">{{ h.ACTION_AT | date:'dd-MM-yyyy · HH:mm' }}</span>
          </div>
          <div
            class="wt-remark"
            *ngIf="h.REMARK"
            [class.is-fifo]="h.ISSUE_MODE === 'fifo'"
            [class.is-batch]="h.ISSUE_MODE === 'batch'"
          >
            <span
              class="wt-issue-tag"
              *ngIf="h.ISSUE_MODE"
              [class.is-fifo]="h.ISSUE_MODE === 'fifo'"
              [class.is-batch]="h.ISSUE_MODE === 'batch'"
            >{{ h.ISSUE_MODE === 'fifo' ? 'Auto FIFO' : 'Selected Batch' }}</span>
            <span>{{ h.REMARK }}</span>
          </div>
        </div>
      </div>

      <!-- Active In-Transit Tracker Node (when request is still moving) -->
      <div class="wt-step is-tracker-here" *ngIf="state().nextLabel as nextLabel">
        <div class="wt-rail-col" aria-hidden="true">
          <span class="wt-sonar r1"></span>
          <span class="wt-sonar r2"></span>
          <span class="wt-halo"><i></i><i></i><i></i><i></i></span>

          <div class="wt-node tracker-orb in-transit">
            <svg class="wt-truck driving" viewBox="0 0 32 32" fill="none">
              <!-- Headlight beam cone -->
              <polygon points="27,16 32,12 32,22 27,19" fill="#fde047" opacity="0.5" />
              <!-- Exhaust puffs -->
              <circle cx="1.5" cy="18" r="1.3" class="wt-puff p1" />
              <circle cx="0.5" cy="15.5" r="1" class="wt-puff p2" />
              <!-- Cargo & Cab -->
              <rect x="3" y="9" width="16" height="12" rx="2.5" fill="#ffffff" />
              <line x1="6.5" y1="13" x2="15" y2="13" stroke="#2563eb" stroke-width="1.4" stroke-linecap="round" opacity="0.55" />
              <line x1="6.5" y1="16.5" x2="12.5" y2="16.5" stroke="#2563eb" stroke-width="1.4" stroke-linecap="round" opacity="0.45" />
              <path d="M19 12h5.2l3.8 3.8V21h-9v-9z" fill="#dbeafe" />
              <path d="M21 14h2.8l2.2 2.2H21V14z" fill="#1d4ed8" />
              <circle cx="27.2" cy="18.2" r="1.4" fill="#fde047" />
              <g class="wt-wheel-g spinning" transform="translate(8.5, 22)">
                <circle cx="0" cy="0" r="3" fill="#0f172a" stroke="#ffffff" stroke-width="1.2" />
                <line x1="-1.8" y1="0" x2="1.8" y2="0" stroke="#93c5fd" stroke-width="1" />
                <line x1="0" y1="-1.8" x2="0" y2="1.8" stroke="#93c5fd" stroke-width="1" />
              </g>
              <g class="wt-wheel-g spinning" transform="translate(23.5, 22)">
                <circle cx="0" cy="0" r="3" fill="#0f172a" stroke="#ffffff" stroke-width="1.2" />
                <line x1="-1.8" y1="0" x2="1.8" y2="0" stroke="#93c5fd" stroke-width="1" />
                <line x1="0" y1="-1.8" x2="0" y2="1.8" stroke="#93c5fd" stroke-width="1" />
              </g>
            </svg>
          </div>
        </div>

        <div class="wt-card is-glowing is-active-transit">
          <div class="wt-card-head">
            <div class="wt-card-left">
              <span class="wt-state-chip live"><span class="chip-dot"></span> LIVE TRACKER</span>
              <span class="wt-next-title">{{ nextLabel }}</span>
            </div>
            <span class="wt-time">In Progress</span>
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [
    `
      .wt-timeline {
        position: relative;
        overflow: hidden;
        padding: 18px 20px;
        display: flex;
        flex-direction: column;
        border-bottom: 1px solid #f1f5f9;
      }

      .wt-timeline::before {
        content: '';
        position: absolute;
        left: 0;
        right: 0;
        top: 0;
        height: 64px;
        pointer-events: none;
        z-index: 4;
        background: linear-gradient(
          180deg,
          transparent 0%,
          rgba(59, 130, 246, 0.12) 42%,
          rgba(56, 189, 248, 0.48) 50%,
          rgba(59, 130, 246, 0.06) 58%,
          transparent 100%
        );
        animation: wtScanBeam 0.72s cubic-bezier(0.22, 1, 0.36, 1) 1 forwards;
      }

      @keyframes wtScanBeam {
        0% { transform: translateY(-64px); opacity: 0; }
        15% { opacity: 1; }
        85% { opacity: 0.85; }
        100% { transform: translateY(360px); opacity: 0; }
      }

      .wt-empty {
        padding: 12px 0;
        font-size: 13px;
        color: #64748b;
      }

      .wt-step {
        display: flex;
        align-items: stretch;
        gap: 16px;
        animation: wtStepEnter 0.42s cubic-bezier(0.22, 1, 0.36, 1) both;
      }

      @keyframes wtStepEnter {
        from {
          opacity: 0;
          transform: translateY(10px) scale(0.985);
        }
        to {
          opacity: 1;
          transform: translateY(0) scale(1);
        }
      }

      .wt-rail-col {
        position: relative;
        width: 44px;
        min-width: 44px;
        display: flex;
        flex-direction: column;
        align-items: center;
      }

      .wt-node {
        width: 34px;
        height: 34px;
        min-width: 34px;
        border-radius: 50%;
        display: grid;
        place-items: center;
        position: relative;
        z-index: 2;
        transition: transform 0.25s ease, box-shadow 0.25s ease;
      }

      .wt-step:hover .wt-node {
        transform: scale(1.07);
      }

      .wt-node svg {
        width: 15px;
        height: 15px;
      }

      .wt-node.submitted {
        background: #dbeafe;
        color: #1d4ed8;
        box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.14);
      }
      .wt-node.hod {
        background: #e0e7ff;
        color: #4338ca;
        box-shadow: 0 0 0 4px rgba(99, 102, 241, 0.15);
      }
      .wt-node.approved {
        background: #dcfce7;
        color: #15803d;
        box-shadow: 0 0 0 4px rgba(34, 197, 94, 0.15);
      }
      .wt-node.partial {
        background: #fef3c7;
        color: #b45309;
        box-shadow: 0 0 0 4px rgba(245, 158, 11, 0.18);
      }
      .wt-node.issued {
        background: linear-gradient(135deg, #10b981, #059669);
        color: #ffffff;
        box-shadow: 0 0 18px rgba(16, 185, 129, 0.45), 0 0 0 4px rgba(16, 185, 129, 0.18);
      }
      .wt-node.rejected {
        background: linear-gradient(135deg, #ef4444, #dc2626);
        color: #ffffff;
        box-shadow: 0 0 18px rgba(239, 68, 68, 0.45), 0 0 0 4px rgba(239, 68, 68, 0.18);
      }

      .wt-node.tracker-orb {
        width: 42px;
        height: 42px;
        min-width: 42px;
      }

      .wt-node.tracker-orb.in-transit {
        background: linear-gradient(135deg, #3b82f6 0%, #0284c7 100%);
        color: #ffffff;
        box-shadow: 0 0 22px rgba(37, 99, 235, 0.55), 0 0 0 4px rgba(59, 130, 246, 0.22);
      }

      .wt-node.tracker-orb svg.wt-truck {
        width: 24px;
        height: 24px;
      }

      /* Expanding Radar Sonar Rings */
      .wt-sonar {
        position: absolute;
        top: 21px;
        left: 22px;
        width: 42px;
        height: 42px;
        border-radius: 50%;
        transform: translate(-50%, -50%) scale(1);
        border: 2px solid rgba(37, 99, 235, 0.65);
        pointer-events: none;
        z-index: 1;
        animation: wtSonar 2.1s cubic-bezier(0.16, 1, 0.3, 1) infinite;
      }
      .wt-sonar.r2 {
        animation-delay: 1.05s;
      }
      .wt-sonar.issued {
        border-color: rgba(16, 185, 129, 0.65);
      }
      .wt-sonar.halted {
        border-color: rgba(239, 68, 68, 0.65);
      }

      @keyframes wtSonar {
        0% {
          transform: translate(-50%, -50%) scale(0.95);
          opacity: 0.85;
        }
        100% {
          transform: translate(-50%, -50%) scale(1.85);
          opacity: 0;
        }
      }

      /* Subtle Orbiting Particle Halo around the active tracker orb */
      .wt-halo {
        position: absolute;
        top: 21px;
        left: 22px;
        width: 56px;
        height: 56px;
        pointer-events: none;
        z-index: 1;
        animation: wtHaloOrbit 6.5s linear infinite;
      }
      .wt-halo i {
        position: absolute;
        width: 4px;
        height: 4px;
        border-radius: 50%;
        background: #60a5fa;
        box-shadow: 0 0 6px rgba(96, 165, 250, 0.85);
      }
      .wt-halo.issued i { background: #34d399; box-shadow: 0 0 6px rgba(52, 211, 153, 0.85); }
      .wt-halo.halted i { background: #f87171; box-shadow: 0 0 6px rgba(248, 113, 113, 0.85); }
      .wt-halo i:nth-child(1) { top: 0; left: 50%; transform: translateX(-50%); }
      .wt-halo i:nth-child(2) { right: 0; top: 50%; transform: translateY(-50%); opacity: 0.7; }
      .wt-halo i:nth-child(3) { bottom: 0; left: 50%; transform: translateX(-50%); }
      .wt-halo i:nth-child(4) { left: 0; top: 50%; transform: translateY(-50%); opacity: 0.7; }

      @keyframes wtHaloOrbit {
        from { transform: translate(-50%, -50%) rotate(0deg); }
        to { transform: translate(-50%, -50%) rotate(360deg); }
      }

      /* Glowing Conduit Spine */
      .wt-conduit {
        position: relative;
        width: 4px;
        flex: 1;
        min-height: 22px;
        margin: 5px 0;
        border-radius: 999px;
        background: linear-gradient(180deg, rgba(59, 130, 246, 0.28), rgba(14, 165, 233, 0.45));
        overflow: hidden;
      }

      .wt-timeline.is-issued .wt-conduit {
        background: linear-gradient(180deg, rgba(34, 197, 94, 0.32), rgba(16, 185, 129, 0.55));
      }
      .wt-timeline.is-halted .wt-conduit {
        background: linear-gradient(180deg, rgba(239, 68, 68, 0.25), rgba(220, 38, 38, 0.45));
      }

      .wt-conduit-packet {
        position: absolute;
        left: 0;
        right: 0;
        height: 18px;
        border-radius: 999px;
        background: linear-gradient(180deg, transparent, #60a5fa, #ffffff, transparent);
        animation: wtPacketDrop 1.5s linear infinite;
      }
      .wt-timeline.is-issued .wt-conduit-packet {
        background: linear-gradient(180deg, transparent, #34d399, #ffffff, transparent);
      }
      .wt-timeline.is-halted .wt-conduit-packet {
        background: linear-gradient(180deg, transparent, #f87171, #fca5a5, transparent);
      }

      @keyframes wtPacketDrop {
        0% {
          top: -18px;
          opacity: 0.2;
        }
        50% {
          opacity: 1;
        }
        100% {
          top: 100%;
          opacity: 0.2;
        }
      }

      /* Truck Micro-Motions */
      .wt-truck.driving {
        animation: wtTruckBounce 0.7s ease-in-out infinite;
      }
      @keyframes wtTruckBounce {
        0%,
        100% {
          transform: translateY(0);
        }
        50% {
          transform: translateY(-1.8px);
        }
      }

      .wt-wheel-g.spinning {
        animation: wtWheelSpin 0.45s linear infinite;
      }
      @keyframes wtWheelSpin {
        from {
          transform: rotate(0deg);
        }
        to {
          transform: rotate(360deg);
        }
      }

      .wt-puff {
        fill: #e0f2fe;
        opacity: 0;
      }
      .wt-puff.p1 {
        animation: wtPuff 1.1s ease-out infinite;
      }
      .wt-puff.p2 {
        animation: wtPuff 1.1s ease-out 0.45s infinite;
      }
      @keyframes wtPuff {
        0% {
          opacity: 0.85;
          transform: translate(0, 0) scale(0.8);
        }
        100% {
          opacity: 0;
          transform: translate(-4px, -4px) scale(1.6);
        }
      }

      .wt-lamp {
        fill: #fde047;
      }
      .wt-truck.halted .wt-lamp {
        fill: #fb923c;
        animation: wtHazard 0.65s step-start infinite;
      }
      @keyframes wtHazard {
        0%,
        100% {
          opacity: 1;
        }
        50% {
          opacity: 0.15;
        }
      }

      /* Timeline Cards */
      .wt-card {
        flex: 1;
        margin-bottom: 14px;
        padding: 12px 16px;
        border-radius: 12px;
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        display: flex;
        flex-direction: column;
        gap: 7px;
        position: relative;
        overflow: hidden;
        transition: transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease;
      }

      .wt-step:last-child .wt-card {
        margin-bottom: 0;
      }

      .wt-card:hover {
        transform: translateX(3px);
        border-color: #bfdbfe;
      }

      .wt-card.is-glowing {
        background: linear-gradient(135deg, #ffffff 0%, #eff6ff 100%);
        border-color: rgba(59, 130, 246, 0.55);
        box-shadow: 0 6px 22px rgba(37, 99, 235, 0.16), inset 3px 0 0 #2563eb;
      }
      .wt-timeline.is-issued .wt-card.is-glowing {
        background: linear-gradient(135deg, #ffffff 0%, #ecfdf5 100%);
        border-color: rgba(16, 185, 129, 0.55);
        box-shadow: 0 6px 22px rgba(16, 185, 129, 0.18), inset 3px 0 0 #10b981;
      }
      .wt-timeline.is-halted .wt-card.is-glowing {
        background: linear-gradient(135deg, #ffffff 0%, #fef2f2 100%);
        border-color: rgba(239, 68, 68, 0.55);
        box-shadow: 0 6px 22px rgba(239, 68, 68, 0.18), inset 3px 0 0 #ef4444;
      }

      .wt-card.is-glowing::after {
        content: '';
        position: absolute;
        inset: 0;
        background: linear-gradient(105deg, transparent 35%, rgba(255, 255, 255, 0.45) 50%, transparent 65%);
        transform: translateX(-100%);
        animation: wtCardSweep 3.4s ease-in-out infinite;
        pointer-events: none;
      }
      @keyframes wtCardSweep {
        0% {
          transform: translateX(-100%);
        }
        45%,
        100% {
          transform: translateX(120%);
        }
      }

      .wt-card-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }

      .wt-card-left {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }

      .wt-badge {
        padding: 3px 9px;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.02em;
      }
      .wt-badge.submitted {
        background: #dbeafe;
        color: #1d4ed8;
      }
      .wt-badge.hod {
        background: #e0e7ff;
        color: #4338ca;
      }
      .wt-badge.approved {
        background: #dcfce7;
        color: #15803d;
      }
      .wt-badge.partial {
        background: #fef3c7;
        color: #b45309;
      }
      .wt-badge.issued {
        background: #d1fae5;
        color: #047857;
      }
      .wt-badge.rejected {
        background: #fee2e2;
        color: #b91c1c;
      }

      .wt-actor {
        font-size: 13px;
        font-weight: 600;
        color: #1e293b;
      }

      .wt-next-title {
        font-size: 13px;
        font-weight: 700;
        color: #1e3a8a;
      }

      .wt-state-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 2px 8px;
        border-radius: 999px;
        font-size: 10px;
        font-weight: 800;
        letter-spacing: 0.05em;
      }
      .wt-state-chip.live {
        background: #2563eb;
        color: #ffffff;
        box-shadow: 0 2px 10px rgba(37, 99, 235, 0.35);
      }
      .wt-state-chip.done {
        background: #10b981;
        color: #ffffff;
      }
      .wt-state-chip.halted {
        background: #ef4444;
        color: #ffffff;
      }
      .chip-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: #ffffff;
        animation: wtChipBlink 1.2s ease-in-out infinite;
      }
      .wt-state-chip.done .chip-dot,
      .wt-state-chip.halted .chip-dot {
        animation: none;
      }
      @keyframes wtChipBlink {
        0%,
        100% {
          opacity: 1;
        }
        50% {
          opacity: 0.3;
        }
      }

      .wt-time {
        font-size: 12px;
        color: #64748b;
        font-variant-numeric: tabular-nums;
      }

      .wt-remark {
        font-size: 12.5px;
        color: #475569;
        padding: 6px 10px;
        border-left: 2.5px solid #cbd5e1;
        background: #ffffff;
        border-radius: 0 8px 8px 0;
      }

      /* Night Mode */
      :host-context(:root[data-theme='dark']) .wt-timeline {
        border-bottom-color: rgba(255, 255, 255, 0.08);
      }
      :host-context(:root[data-theme='dark']) .wt-empty {
        color: #94a3b8;
      }
      :host-context(:root[data-theme='dark']) .wt-card {
        background: rgba(255, 255, 255, 0.04);
        border-color: rgba(255, 255, 255, 0.09);
      }
      :host-context(:root[data-theme='dark']) .wt-card:hover {
        border-color: rgba(96, 165, 250, 0.35);
      }
      :host-context(:root[data-theme='dark']) .wt-card.is-glowing {
        background: linear-gradient(135deg, rgba(30, 58, 138, 0.32) 0%, rgba(15, 23, 42, 0.85) 100%);
        border-color: rgba(96, 165, 250, 0.6);
        box-shadow: 0 0 24px rgba(59, 130, 246, 0.25), inset 3px 0 0 #60a5fa;
      }
      :host-context(:root[data-theme='dark']) .wt-timeline.is-issued .wt-card.is-glowing {
        background: linear-gradient(135deg, rgba(6, 78, 59, 0.36) 0%, rgba(15, 23, 42, 0.85) 100%);
        border-color: rgba(52, 211, 153, 0.6);
        box-shadow: 0 0 24px rgba(16, 185, 129, 0.26), inset 3px 0 0 #34d399;
      }
      :host-context(:root[data-theme='dark']) .wt-timeline.is-halted .wt-card.is-glowing {
        background: linear-gradient(135deg, rgba(127, 29, 29, 0.36) 0%, rgba(15, 23, 42, 0.85) 100%);
        border-color: rgba(248, 113, 113, 0.6);
        box-shadow: 0 0 24px rgba(239, 68, 68, 0.26), inset 3px 0 0 #f87171;
      }
      :host-context(:root[data-theme='dark']) .wt-card.is-glowing::after {
        background: linear-gradient(105deg, transparent 35%, rgba(255, 255, 255, 0.08) 50%, transparent 65%);
      }
      :host-context(:root[data-theme='dark']) .wt-actor {
        color: #f8fafc;
      }
      :host-context(:root[data-theme='dark']) .wt-next-title {
        color: #93c5fd;
      }
      :host-context(:root[data-theme='dark']) .wt-time {
        color: #94a3b8;
      }
      :host-context(:root[data-theme='dark']) .wt-remark {
        background: rgba(15, 23, 42, 0.7);
        border-left-color: rgba(96, 165, 250, 0.55);
        color: #cbd5e1;
      }

      /* Theme-matched FIFO vs Selected Batch distinction */
      .wt-remark.is-fifo,
      .wt-remark.is-batch {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      .wt-remark.is-fifo {
        border-left-color: #10b981;
      }
      .wt-remark.is-batch {
        border-left-color: #6366f1;
      }
      .wt-issue-tag {
        display: inline-flex;
        align-items: center;
        padding: 2px 7px;
        border-radius: 999px;
        font-size: 10px;
        font-weight: 700;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        flex-shrink: 0;
      }
      .wt-issue-tag.is-fifo {
        background: rgba(16, 185, 129, 0.14);
        color: #047857;
        border: 1px solid rgba(16, 185, 129, 0.32);
      }
      .wt-issue-tag.is-batch {
        background: rgba(99, 102, 241, 0.13);
        color: #4338ca;
        border: 1px solid rgba(99, 102, 241, 0.32);
      }
      :host-context(:root[data-theme='dark']) .wt-remark.is-fifo {
        border-left-color: rgba(52, 211, 153, 0.72);
        background: rgba(6, 78, 59, 0.22);
        color: #d1fae5;
      }
      :host-context(:root[data-theme='dark']) .wt-remark.is-batch {
        border-left-color: rgba(129, 140, 248, 0.75);
        background: rgba(49, 46, 129, 0.24);
        color: #e0e7ff;
      }
      :host-context(:root[data-theme='dark']) .wt-issue-tag.is-fifo {
        background: rgba(16, 185, 129, 0.18);
        color: #6ee7b7;
        border-color: rgba(52, 211, 153, 0.38);
      }
      :host-context(:root[data-theme='dark']) .wt-issue-tag.is-batch {
        background: rgba(99, 102, 241, 0.22);
        color: #a5b4fc;
        border-color: rgba(129, 140, 248, 0.42);
      }

      @media (max-width: 560px) {
        .wt-timeline {
          padding: 14px 12px;
        }
        .wt-step {
          gap: 10px;
        }
        .wt-rail-col {
          width: 38px;
          min-width: 38px;
        }
        .wt-sonar {
          left: 19px;
        }
        .wt-card {
          padding: 10px 12px;
        }
      }
    `
  ]
})
export class WorkflowTrackerComponent {
  status = input.required<string>();
  history = input<TrackerHistoryItem[]>([]);

  state = computed(() => {
    const s = this.status();
    const isIssued = s === 'ISSUED';
    const isHalted = s === 'REJECTED' || s === 'CANCELLED';

    let nextLabel: string | null = null;
    if (s === 'PENDING_HOD' || s === 'PENDING') {
      nextLabel = 'Awaiting Department HOD Review';
    } else if (s === 'MODIFY') {
      nextLabel = 'Modification Requested — Awaiting Requester Resubmission';
    } else if (s === 'HOD_APPROVED') {
      nextLabel = 'Awaiting Admin Final Approval';
    } else if (s === 'APPROVED') {
      nextLabel = 'Ready for Store Issue (Stock OUT)';
    } else if (s === 'PARTIAL' || s === 'PARTIALLY_ISSUED') {
      nextLabel = 'Partial Issue — Remaining Items Pending Stock OUT';
    }

    return { isIssued, isHalted, nextLabel };
  });

  stageClass(action: string): string {
    switch (action) {
      case 'SUBMITTED':
      case 'RESUBMITTED':
        return 'submitted';
      case 'HOD_CONFIRMED':
      case 'HOD_MODIFIED':
      case 'HOD_APPROVED':
        return 'hod';
      case 'APPROVED':
        return 'approved';
      case 'MODIFY_REQUESTED':
      case 'PARTIAL_ISSUED':
      case 'PARTIAL':
        return 'partial';
      case 'ISSUED':
        return 'issued';
      case 'REJECTED':
      case 'CANCELLED':
        return 'rejected';
      default:
        return 'submitted';
    }
  }
}
