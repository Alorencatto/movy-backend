import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Put, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { UserRole } from '@open-gym/domain';
import type { Response } from 'express';
import { type AuthUser, CurrentUser, Roles } from '../common/auth/decorators';
import { AnamnesisResponseDto, SaveAnamnesisDto } from './anamnesis.dto';
import { AnamnesisService } from './anamnesis.service';

const latestVersionSchema = {
  oneOf: [
    { $ref: getSchemaPath(AnamnesisResponseDto) },
    { type: 'object', nullable: true, enum: [null] },
  ],
};

@ApiBearerAuth()
@ApiTags('Anamnesis')
@ApiExtraModels(AnamnesisResponseDto)
@Controller()
export class AnamnesisController {
  constructor(private readonly anamnesis: AnamnesisService) {}

  @Get('me/anamnesis')
  @Roles(UserRole.TRAINEE)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "Get the authenticated student's latest questionnaire" })
  @ApiOkResponse({ schema: latestVersionSchema })
  async getMine(@CurrentUser() user: AuthUser, @Res() response: Response) {
    response.json(await this.anamnesis.get(user.id));
  }

  @Put('me/anamnesis')
  @Roles(UserRole.TRAINEE)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "Save a new version of the authenticated student's questionnaire" })
  @ApiOkResponse({ type: AnamnesisResponseDto })
  saveMine(@CurrentUser() user: AuthUser, @Body() dto: SaveAnamnesisDto) {
    return this.anamnesis.save(user.id, dto);
  }

  @Get('students/:id/anamnesis')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "Get the latest questionnaire of an actively linked student" })
  @ApiOkResponse({ schema: latestVersionSchema })
  @ApiNotFoundResponse({ description: 'Student not found or link inactive' })
  async getStudent(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() response: Response,
  ) {
    response.json(await this.anamnesis.get(id, user.id));
  }

  @Put('students/:id/anamnesis')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "Save a new questionnaire version for an actively linked student" })
  @ApiOkResponse({ type: AnamnesisResponseDto })
  @ApiNotFoundResponse({ description: 'Student not found or link inactive' })
  saveStudent(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SaveAnamnesisDto,
  ) {
    return this.anamnesis.save(id, dto, user.id);
  }
}
