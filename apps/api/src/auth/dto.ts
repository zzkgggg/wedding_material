import { UserRole } from '@prisma/client';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  IsByteLength,
} from 'class-validator';

function normalizeLowercaseString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim().toLowerCase() : value;
}

function normalizeUsernameInput(value: unknown): unknown {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value;
}

export class LoginDto {
  @ApiProperty({ example: 'seker@example.com', format: 'email' })
  @Transform(({ value }: { value: unknown }) => normalizeLowercaseString(value))
  @IsString()
  @IsEmail({}, { message: '请输入有效的邮箱地址。' })
  @MaxLength(254)
  email!: string;

  @ApiProperty({ minLength: 6, maxLength: 128, writeOnly: true })
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  password!: string;
}

export class ChangePasswordDto {
  @ApiProperty({ minLength: 6, maxLength: 128, writeOnly: true })
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  currentPassword!: string;

  @ApiProperty({ minLength: 6, maxLength: 128, writeOnly: true })
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  @IsByteLength(0, 72, { message: '密码不能超过 72 个 UTF-8 字节。' })
  newPassword!: string;
}

export class UpdateUsernameDto {
  @ApiProperty({ example: '张三', minLength: 1, maxLength: 64 })
  @Transform(({ value }: { value: unknown }) => normalizeUsernameInput(value))
  @IsString()
  @MinLength(1, { message: '用户名不能为空。' })
  @MaxLength(64, { message: '用户名不能超过 64 个字符。' })
  username!: string;
}

export class ResetPasswordDto {
  @ApiProperty({ minLength: 6, maxLength: 128, writeOnly: true })
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  @IsByteLength(0, 72, { message: '密码不能超过 72 个 UTF-8 字节。' })
  newPassword!: string;
}

export class SetUserDisabledDto {
  @ApiProperty()
  @IsBoolean()
  disabled!: boolean;
}

export class UpdatePrivacyVisibilityDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiProperty({ enum: [1, 3, 6, 12, 24], default: 3 })
  @IsInt()
  @IsIn([1, 3, 6, 12, 24])
  durationHours!: number;
}

export class CreateUserDto {
  @ApiProperty({ example: 'new-user@example.com', format: 'email' })
  @Transform(({ value }: { value: unknown }) => normalizeLowercaseString(value))
  @IsString()
  @IsEmail({}, { message: '请输入有效的邮箱地址。' })
  @MaxLength(254)
  email!: string;

  @ApiPropertyOptional({ example: '张三', minLength: 1, maxLength: 64 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => normalizeUsernameInput(value))
  @IsString()
  @MinLength(1, { message: '用户名不能为空。' })
  @MaxLength(64, { message: '用户名不能超过 64 个字符。' })
  username?: string;

  @ApiProperty({ minLength: 6, maxLength: 128, writeOnly: true })
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  @IsByteLength(0, 72, { message: '密码不能超过 72 个 UTF-8 字节。' })
  password!: string;

  @ApiPropertyOptional({ enum: UserRole, default: UserRole.USER })
  @IsOptional()
  @IsEnum(UserRole)
  role: UserRole = UserRole.USER;
}
