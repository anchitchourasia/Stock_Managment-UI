
import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './home.html',
  styleUrl: './home.css'
})
export class Home {

  email = '';
  password = '';

  showPassword = false;
  rememberMe = false;

  message = '';

  login() {
    if (!this.email || !this.password) {
      this.message = 'Please enter your email and password.';
      return;
    }

    this.message = 'Login successful! Welcome to Angular.';
  }

}
