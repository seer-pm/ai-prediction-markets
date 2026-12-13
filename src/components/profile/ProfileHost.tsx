import ErrorBoundary from "@/components/ErrorBoundary";
import { ProfileDialog } from "@/components/lazyViews";
import { Button, Dialog } from "@/components/ui";
import { Suspense, type ComponentProps } from "react";

type Props = ComponentProps<typeof ProfileDialog>;

/**
 * The profile dialog, in its own file, mounted as soon as a wallet is connected. If that file
 * cannot be had, only the dialog is lost: without a boundary of its own here the error took the
 * whole page with it, opened or not. Pressing Profile then says so.
 */
export function ProfileHost(props: Props) {
  return (
    <ErrorBoundary fallback={() => <ProfileUnavailable {...props} />}>
      <Suspense fallback={null}>
        <ProfileDialog {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}

function ProfileUnavailable({ open, onOpenChange }: Props) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Profile"
      size="sm"
      footer={
        <Button variant="primary" onClick={() => window.location.reload()} fullWidth>
          Reload the page
        </Button>
      }
    >
      <p className="text-body text-ink-2">
        Your profile could not be loaded. The site may have been updated since you opened it. Reload the page and try
        again.
      </p>
    </Dialog>
  );
}
