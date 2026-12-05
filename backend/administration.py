"""Input models for the catalog and account administration API."""
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, HttpUrl, StrictBool, StrictInt


RecordId = Annotated[StrictInt, Field(gt=0, le=9223372036854775807)]
ProgramStatus = Literal['draft', 'published', 'archived']
ReportReason = Literal['broken_link', 'outdated_contact', 'unavailable', 'incorrect_eligibility']
ReferralAccess = Literal['none', 'view', 'update']


class AdminInput(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)


class CatalogContact(AdminInput):
    name: str = Field(min_length=1, max_length=180)
    description: str | None = Field(default=None, max_length=8000)
    website_url: HttpUrl | None = None
    contact_email: str | None = Field(default=None, max_length=254, pattern=r'^[^\s@]+@[^\s@]+\.[^\s@]+$')
    contact_phone: str | None = Field(default=None, max_length=120)


class OrganizationInput(CatalogContact):
    organization_type: Literal['vso', 'nonprofit', 'government', 'other']


class CategoryInput(AdminInput):
    name: str = Field(min_length=1, max_length=100)
    slug: str = Field(min_length=1, max_length=100, pattern=r'^[a-z0-9]+([-_][a-z0-9]+)*$')


StateCode = Annotated[str, Field(pattern=r'^[A-Z]{2}$')]


class NationwideArea(AdminInput):
    area_type: Literal['nationwide']
    state_code: None = None
    city: None = None


class StatewideArea(AdminInput):
    area_type: Literal['statewide']
    state_code: StateCode
    city: None = None


class LocalArea(AdminInput):
    area_type: Literal['local']
    state_code: StateCode
    city: str = Field(min_length=1, max_length=120)


class EligibilityInput(AdminInput):
    criterion_name: str = Field(min_length=1, max_length=180)
    criterion_description: str = Field(min_length=1, max_length=4000)
    source_url: HttpUrl | None = None


class ProviderProgramInput(CatalogContact):
    application_url: HttpUrl | None = None
    delivery_mode: Literal['in_person', 'online', 'hybrid']


class ProgramInput(ProviderProgramInput):
    organization_id: RecordId
    program_type: str = Field(default='service', min_length=1, max_length=120)
    eligibility_notes: str | None = Field(default=None, max_length=8000)
    last_verified_at: AwareDatetime | None = None
    category_ids: list[RecordId] = Field(max_length=100)
    service_areas: list[Annotated[NationwideArea | StatewideArea | LocalArea, Field(discriminator='area_type')]] = Field(max_length=200)
    criteria: list[EligibilityInput] = Field(max_length=100)


class ProgramStatusInput(AdminInput):
    status: ProgramStatus
    confirmation: ProgramStatus


class AccountInput(AdminInput):
    user_id: UUID
    role: Literal['veteran', 'case_manager', 'caregiver', 'organization']
    status: Literal['active', 'suspended']
    organization_id: RecordId | None = None
    confirmation: Literal['change_account']


class ProgramReportInput(AdminInput):
    reason: ReportReason


class ReferralConsentInput(AdminInput):
    access: ReferralAccess


class OrganizationReferralInput(AdminInput):
    shared: StrictBool
    organization_id: RecordId | None = None


class DeletePrivateDataInput(AdminInput):
    confirmation: Literal['DELETE MY DATA']
