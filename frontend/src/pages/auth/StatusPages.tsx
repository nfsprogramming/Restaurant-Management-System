import { ButtonLink, StateBlock } from '../../components/ui/Button';
import { IconAlert, IconHome } from '../../components/ui/Icons';

export function UnauthorizedPage() {
  return (
    <div className="center-page">
      <div className="center-page__inner">
        <div className="center-page__code">403</div>
        <StateBlock
          icon={<IconAlert width={28} height={28} />}
          title="This module isn't available for your role"
          description="Your account is signed in, but it doesn't have permission to open this page. Ask an administrator if you need access."
          action={
            <ButtonLink to="/" variant="primary">
              <IconHome width={16} height={16} />
              Back to home
            </ButtonLink>
          }
        />
      </div>
    </div>
  );
}

export function NotFoundPage() {
  return (
    <div className="center-page">
      <div className="center-page__inner">
        <div className="center-page__code">404</div>
        <StateBlock
          icon={<IconAlert width={28} height={28} />}
          title="Page not found"
          description="The page you're looking for doesn't exist or was moved."
          action={
            <ButtonLink to="/" variant="primary">
              <IconHome width={16} height={16} />
              Back to home
            </ButtonLink>
          }
        />
      </div>
    </div>
  );
}
