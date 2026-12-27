import { MotionConfig } from "framer-motion";
import { ToastProvider } from "../hooks/useToast";

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider>{children}</ToastProvider>
    </MotionConfig>
  );
}
