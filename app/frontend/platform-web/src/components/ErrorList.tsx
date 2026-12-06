export function ErrorList({ errors }: { errors: string[] }): JSX.Element {
  return (
    <div className="errors" role="alert">
      <ul>
        {errors.map((message) => (
          <li key={message}>{message}</li>
        ))}
      </ul>
    </div>
  );
}
