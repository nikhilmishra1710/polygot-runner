import { type ReactNode } from "react";

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
}

export default function AuthLayout({ title, subtitle, children }: AuthLayoutProps) {
  return (
    <div className="grid h-screen grid-cols-[1.15fr_0.85fr] bg-paper text-ink max-lg:grid-cols-1">
      <div className="hidden flex-col justify-center border-r border-line px-14 lg:flex">
        <div className="flex items-center gap-2.5 text-base font-semibold">
          <span className="grid h-[22px] w-[22px] place-items-center rounded-[5px] border-[1.5px] border-ink font-mono text-[12px]">
            &gt;_
          </span>
          Polyglot Runtime
        </div>
        <h1 className="mt-9 max-w-[14ch] text-[40px] font-semibold leading-[1.08] tracking-[-1.4px]">
          Run Python and C++ in one place.
        </h1>
        <p className="mt-3.5 max-w-[38ch] text-base leading-relaxed text-muted">
          Write a program, run it in an isolated sandbox, and read the output as it streams.
        </p>
        <pre className="mt-6 max-w-[420px] overflow-auto rounded-md border border-g-line bg-g-bg p-4 font-mono text-[13px] leading-relaxed text-g-ink">
          <span className="text-[#6EA8FE]">def</span>{" "}
          <span className="text-[#79C0FF]">main</span>():{"\n"}
          {"  "}print(<span className="text-[#7EE787]">"Hello from runner"</span>){"\n\n"}
          <span className="text-[#6E7681]"># stdout</span>
          {"\n"}Hello from runner
        </pre>
      </div>

      <div className="flex items-center px-14 max-lg:justify-center">
        <div className="ml-auto w-full max-w-[340px] max-lg:ml-0">
          <h2 className="text-[22px] font-semibold tracking-tight">{title}</h2>
          <p className="mb-7 mt-1.5 text-[14.5px] text-muted">{subtitle}</p>
          {children}
        </div>
      </div>
    </div>
  );
}