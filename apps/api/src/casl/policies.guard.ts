import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CaslAbilityFactory } from './casl-ability.factory';
import { CHECK_POLICIES_KEY, PolicyHandler } from './check-policies.decorator';

@Injectable()
export class PoliciesGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private abilityFactory: CaslAbilityFactory,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const handlers = this.reflector.getAllAndOverride<PolicyHandler[]>(
      CHECK_POLICIES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!handlers || handlers.length === 0) {
      throw new ForbiddenException(
        'No access policy is defined for this route',
      );
    }

    const { user } = context.switchToHttp().getRequest();
    const ability = await this.abilityFactory.createForUser(user.userId);

    if (!handlers.every((handler) => handler(ability))) {
      throw new ForbiddenException('Insufficient permissions');
    }
    return true;
  }
}
