import { type ReactElement, type ReactNode, cloneElement, useId } from "react";

export function Field({
  label,
  children,
}: { label: string; children: ReactElement<{ id?: string }> }) {
  const generatedId = useId();
  const id = children.props.id ?? generatedId;
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="label">
        {label}
      </label>
      {cloneElement(children, { id })}
    </div>
  );
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
      {error instanceof Error ? error.message : "Terjadi kesalahan."}
    </p>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="card text-center text-slate-600">{children}</div>;
}
