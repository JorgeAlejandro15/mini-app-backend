import { ValidationError } from 'class-validator';
import { validationExceptionFactory } from './validation.exception-factory';

describe('validationExceptionFactory', () => {
  it('flattens nested property paths without values', () => {
    const errors = [
      {
        property: 'products',
        children: [
          {
            property: 'price',
            constraints: { matches: 'Precio inválido' },
          },
        ],
      },
    ] as ValidationError[];

    const error = validationExceptionFactory(errors);

    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.details).toEqual([
      { field: 'products.price', message: 'Precio inválido' },
    ]);
  });

  it('uses the first Spanish constraint message available', () => {
    const errors = [
      { property: 'productId', constraints: { isString: 'Debe ser texto' } },
    ] as ValidationError[];

    expect(validationExceptionFactory(errors).details).toEqual([
      { field: 'productId', message: 'Debe ser texto' },
    ]);
  });
});
