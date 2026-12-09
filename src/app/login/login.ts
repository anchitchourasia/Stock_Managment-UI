import { Component, OnDestroy, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthService } from '../services/auth.service';
import { AquariumToggleComponent } from '../shared/aquarium-toggle/aquarium-toggle.component';
import { PipCompanion } from '../shared/pip-companion/pip-companion';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [FormsModule, PipCompanion, AquariumToggleComponent],
  templateUrl: './login.html',
  styleUrl: './login.css'
})
export class Login implements OnDestroy {
  empCodeInput = signal('');
  rememberMe = signal(true);
  message = signal('');
  empCodeError = signal('');

  focusedField = signal<'none' | 'text' | 'password'>('none');
  hoverSubmit = signal(false);
  submitState = signal<'idle' | 'loading' | 'success' | 'error'>('idle');

  auraX = signal(50);
  auraY = signal(45);

  readonly userServiceUrl = environment.userServiceUrl;

  private loginSub?: Subscription;
  private navTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly authService: AuthService,
    private readonly router: Router
  ) {}

  onStagePointerMove(e: PointerEvent): void {
    const el = e.currentTarget as HTMLElement | null;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.auraX.set(((e.clientX - r.left) / r.width) * 100);
    this.auraY.set(((e.clientY - r.top) / r.height) * 100);
  }

  onEmpCodeFocus(): void {
    this.focusedField.set('text');
    if (this.submitState() === 'error') {
      this.submitState.set('idle');
    }
    this.empCodeError.set('');
  }

  onEmpCodeBlur(): void {
    if (this.focusedField() === 'text') {
      this.focusedField.set('none');
    }
    const raw = this.empCodeInput().trim();
    if (raw && !this.parsePositiveEmpCode(raw)) {
      this.empCodeError.set('Positive ID only');
      this.submitState.set('error');
    }
  }

  login(): void {
    const empCode = this.parsePositiveEmpCode(this.empCodeInput().trim());
    if (!empCode) {
      this.empCodeError.set('Required');
      this.message.set('Please enter a valid positive Employee Code (e.g. 1001).');
      this.submitState.set('error');
      return;
    }

    this.empCodeError.set('');
    this.message.set('');
    this.focusedField.set('none');
    this.submitState.set('loading');

    this.loginSub?.unsubscribe();
    this.loginSub = this.authService.login(empCode, this.rememberMe()).subscribe({
      next: (res) => {
        this.submitState.set('success');
        const rolesLabel = res.roles.length ? res.roles.join(', ') : 'ACTIVE';
        this.message.set(`Welcome, Emp ${res.empCode} (${rolesLabel})`);
        this.navTimer = setTimeout(() => {
          void this.router.navigate(['/dashboard']);
        }, 650);
      },
      error: (err: Error) => {
        this.submitState.set('error');
        this.message.set(err.message || 'Authentication failed.');
      }
    });
  }

  private parsePositiveEmpCode(raw: string): number | null {
    if (!/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }

  ngOnDestroy(): void {
    this.loginSub?.unsubscribe();
    if (this.navTimer) {
      clearTimeout(this.navTimer);
    }
  }
}
