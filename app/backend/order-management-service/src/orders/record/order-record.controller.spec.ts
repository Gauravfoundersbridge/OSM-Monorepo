import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { OrdersModule } from '../orders.module';
import { OrderRecordController, requireVersion } from './order-record.controller';
import { OrdersController } from '../orders.controller';

describe('requireVersion (If-Match)', () => {
  it.each([
    ['3', undefined, 3],
    ['"3"', undefined, 3],
    ['W/"7"', undefined, 7],
    [undefined, 5, 5],
    ['4', 4, 4],
  ])('reads If-Match %s / body %s as version %s', (header, body, expected) => {
    expect(requireVersion(header, body)).toBe(expected);
  });

  it('answers 428 when no version is sent', () => {
    try {
      requireVersion(undefined, undefined);
      throw new Error('expected a throw');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.PRECONDITION_REQUIRED);
    }
  });

  it('answers 400 for a malformed header or a header/body mismatch', () => {
    expect(() => requireVersion('abc')).toThrow(BadRequestException);
    expect(() => requireVersion('3', 4)).toThrow(BadRequestException);
  });
});

describe('OrdersModule route order', () => {
  it('registers OrderRecordController before OrdersController so /orders/exceptions is not an :id', () => {
    const controllers: unknown[] = Reflect.getMetadata('controllers', OrdersModule);
    expect(controllers.indexOf(OrderRecordController)).toBeLessThan(
      controllers.indexOf(OrdersController),
    );
    expect(Reflect.getMetadata(PATH_METADATA, OrderRecordController)).toBe('orders');
  });
});
