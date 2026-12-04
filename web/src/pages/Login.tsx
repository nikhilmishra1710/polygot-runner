import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Label } from "../components/ui/Label";
import AuthLayout from "../components/AuthLayout";

export default function Login() {
  const { login } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);

    // Extract values directly from the DOM to avoid unnecessary React re-renders
    const formData = new FormData(e.currentTarget);
    const username = formData.get("username") as string;
    const password = formData.get("password") as string;

    if (!username || !password) {
      setError("Username and password are required.");
      setIsSubmitting(false);
      return;
    }

    try {
      await login(username, password);
    } catch (err) {
      const axiosError = err as { response?: { status?: number } };
      if (axiosError.response?.status === 401) {
        setError("Invalid username or password.");
      } else {
        setError("An unexpected error occurred. Please try again.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout title="Sign in" subtitle="Continue to your workspace.">
      <form onSubmit={handleSubmit} className="space-y-[18px]">
        {error && (
          <div className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
            {error}
          </div>
        )}

        <div className="space-y-[7px]">
          <Label htmlFor="username" className="text-[13px] text-muted">
            Username
          </Label>
          <Input
            id="username"
            name="username"
            type="text"
            autoComplete="username"
            placeholder="nikhil"
            disabled={isSubmitting}
            required
          />
        </div>

        <div className="space-y-[7px]">
          <Label htmlFor="password" className="text-[13px] text-muted">
            Password
          </Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            placeholder="••••••••"
            disabled={isSubmitting}
            required
          />
        </div>

        <Button type="submit" disabled={isSubmitting} className="mt-1.5 w-full">
          {isSubmitting ? "Signing in…" : "Sign in"}
        </Button>

        <div className="pt-1 text-center text-sm text-muted">
          New here?{" "}
          <Link to="/signup" className="font-medium text-accent hover:underline">
            Create an account
          </Link>
        </div>
      </form>
    </AuthLayout>
  );
}