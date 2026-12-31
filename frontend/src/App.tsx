import { RouterProvider } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { StatusProvider } from './context/StatusContext';
import { AuthProvider } from './context/AuthContext';
import { CartProvider } from './context/CartContext';
import { ToastProvider } from './context/ToastContext';
import { RealtimeProvider } from './realtime/realtime-provider';
import { router } from './routes';
import './App.css';
import './styles/pages.css';
import './styles/customer.css';
import './styles/theme-gold.css';

export default function App() {
  return (
    <ThemeProvider>
      <StatusProvider>
        <AuthProvider>
          <RealtimeProvider>
            <ToastProvider>
              <CartProvider>
                <RouterProvider router={router} />
              </CartProvider>
            </ToastProvider>
          </RealtimeProvider>
        </AuthProvider>
      </StatusProvider>
    </ThemeProvider>
  );
}
