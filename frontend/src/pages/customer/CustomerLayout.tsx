import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useCart } from '../../context/CartContext';
import { useToast } from '../../context/ToastContext';
import { BrandLogo } from '../../components/ui/BrandLogo';
import { IconButton } from '../../components/ui/Button';
import { IconCart, IconLogout, IconUser } from '../../components/ui/Icons';

/** Customer storefront shell — independent from the staff sidebar shell. */
export default function CustomerLayout() {
  const { user, logout } = useAuth();
  const cart = useCart();
  const toast = useToast();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    toast.info('Signed out');
    navigate('/login', { replace: true });
  };

  return (
    <div className="cust-shell">
      <header className="cust-topbar">
        <div className="cust-brand">
          <BrandLogo size={32} />
          <div className="cust-brand__name">
            Restaurant OS
            <span>Guest ordering</span>
          </div>
        </div>

        <nav className="cust-tabs" aria-label="Customer navigation">
          <NavLink
            to="/customer/menu"
            className={({ isActive }) => `cust-tab ${isActive ? 'cust-tab--active' : ''}`}
          >
            Menu
          </NavLink>
          <NavLink
            to="/customer/reserve"
            className={({ isActive }) => `cust-tab ${isActive ? 'cust-tab--active' : ''}`}
          >
            Reserve
          </NavLink>
          <NavLink
            to="/customer/orders"
            className={({ isActive }) => `cust-tab ${isActive ? 'cust-tab--active' : ''}`}
          >
            My orders
          </NavLink>
        </nav>

        <div className="cust-actions">
          <NavLink to="/customer/cart" className="cart-button" aria-label={`Cart, ${cart.count} items`}>
            <IconCart width={16} height={16} />
            <span className="cart-button__count">{cart.count}</span>
          </NavLink>
          {user && (
            <span className="user-chip" title={`Signed in as ${user.username}`}>
              <span className="user-chip__avatar" aria-hidden="true">
                <IconUser width={15} height={15} />
              </span>
              <span className="user-chip__meta">
                <span className="user-chip__name">{user.username}</span>
                <span className="user-chip__role">{user.role}</span>
              </span>
            </span>
          )}
          <IconButton label="Sign out" onClick={handleLogout}>
            <IconLogout />
          </IconButton>
        </div>
      </header>

      <main className="cust-main">
        <Outlet />
      </main>
    </div>
  );
}
