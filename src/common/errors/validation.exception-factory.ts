import { ValidationError } from 'class-validator';
import { AppError } from './app-error';
import { ErrorDetail } from './error-catalog';

export function validationExceptionFactory(
  errors: ValidationError[],
): AppError {
  const details = errors.flatMap((error) => flatten(error, error.property));
  return new AppError('VALIDATION_ERROR', {
    details:
      details.length > 0
        ? details
        : [{ field: 'request', message: 'Dato inválido.' }],
  });
}

function flatten(error: ValidationError, path: string): ErrorDetail[] {
  if (error.children && error.children.length > 0) {
    return error.children.flatMap((child) =>
      flatten(child, `${path}.${child.property}`),
    );
  }

  const messages = Object.values(error.constraints ?? {}).filter(
    (message): message is string => typeof message === 'string',
  );
  return [
    {
      field: path,
      message: messages[0] ?? 'Dato inválido.',
    },
  ];
}
