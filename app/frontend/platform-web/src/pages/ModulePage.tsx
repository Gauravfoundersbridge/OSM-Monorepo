import { PlatformModule } from '../modules';

export function ModulePage({ module }: { module: PlatformModule }): JSX.Element {
  return (
    <main>
      <h1>{module.title}</h1>
      <p>
        Reference: {module.reference}. Backend: <code>{module.service}</code>.
      </p>
      <p>Not built yet.</p>
    </main>
  );
}
