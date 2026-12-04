import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "./cn";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "destructive" | "outline" | "ghost" | "link";
  size?: "default" | "sm" | "lg";
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "default", asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";

    const variants = {
      default:
        "bg-accent text-accent-ink hover:bg-accent/90 disabled:opacity-50 disabled:pointer-events-none",
      destructive:
        "bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 disabled:pointer-events-none",
      outline:
        "border border-line bg-transparent hover:bg-accent/10 text-ink",
      ghost:
        "bg-transparent hover:bg-accent/10 text-ink disabled:opacity-50 disabled:pointer-events-none",
      link: "text-accent underline-offset-4 hover:underline disabled:opacity-50",
    };

    const sizes = {
      default: "h-10 px-4 py-2 text-sm font-medium",
      sm: "h-9 px-3 text-xs font-medium",
      lg: "h-11 px-8 py-3 text-base font-medium",
    };

    return (
      <Comp
        className={cn(
          "inline-flex items-center justify-center rounded-md gap-2 whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:cursor-not-allowed",
          variants[variant],
          sizes[size],
          className,
        )}
        ref={ref}
        {...props}
      />
    );
  },
);

Button.displayName = "Button";

export { Button };
