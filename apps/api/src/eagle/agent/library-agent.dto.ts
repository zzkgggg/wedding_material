import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { LIBRARY_AGENT_KIND_PATTERN } from './library-agent-request-kind';

export class UpdateLibraryAgentInstructionsDto {
  @ApiProperty({
    maxLength: 8000,
    description: 'How the owner wants agents to organise the library.',
  })
  @IsString()
  @MaxLength(8000)
  instructions!: string;

  @ApiProperty({ minimum: 0, description: 'Revision last read; 0 creates the instructions.' })
  @IsInt()
  @Min(0)
  revision!: number;
}

export class LibraryAgentItemInputDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  assetId!: string;

  @ApiProperty({
    type: Object,
    description: 'Meaning depends on the request kind; the registered kind validates it.',
  })
  @IsObject()
  value!: Record<string, unknown>;

  @ApiProperty({ required: false, maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  rationale?: string;
}

export class SubmitLibraryAgentRequestDto {
  @ApiProperty({ pattern: LIBRARY_AGENT_KIND_PATTERN.source })
  @Matches(LIBRARY_AGENT_KIND_PATTERN)
  kind!: string;

  @ApiProperty({ minLength: 1, maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiProperty({ required: false, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  rationale?: string;

  @ApiProperty({ type: [LibraryAgentItemInputDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LibraryAgentItemInputDto)
  items!: LibraryAgentItemInputDto[];
}

export class ReviewLibraryAgentRequestDto {
  @ApiProperty({ enum: ['ACCEPT', 'REJECT'] })
  @IsIn(['ACCEPT', 'REJECT'])
  action!: 'ACCEPT' | 'REJECT';

  @ApiProperty({ type: [String], format: 'uuid' })
  @IsArray()
  @IsUUID('4', { each: true })
  itemIds!: string[];
}

export class ReviewLibraryAgentItemDto {
  @ApiProperty({ enum: ['ACCEPT', 'REJECT'] })
  @IsIn(['ACCEPT', 'REJECT'])
  action!: 'ACCEPT' | 'REJECT';
}

export class LibraryAgentQueryDto {
  @ApiProperty({ required: false, format: 'uuid', description: 'Return the page after this ID.' })
  @IsOptional()
  @IsUUID('4')
  after?: string;

  @ApiProperty({ required: false, minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}
