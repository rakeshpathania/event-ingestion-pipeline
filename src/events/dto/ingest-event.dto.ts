import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class IngestEventDto {
  /** Client-supplied id used for de-duplication. Generated when absent. */
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, { message: 'eventId must be 1-64 chars of letters, digits, _ or -' })
  eventId?: string;

  @IsString()
  @Matches(/^[a-z0-9][a-z0-9_.-]{0,63}$/i, { message: 'type must be 1-64 chars of letters, digits, _, . or -' })
  type: string;

  @IsString()
  @Length(1, 64)
  source: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  occurredAt?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  schemaVersion?: number;

  @IsOptional()
  @IsObject()
  payload?: Record<string, unknown>;
}

export class IngestBatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => IngestEventDto)
  events: IngestEventDto[];
}
