# backend/src/freightcheck/schemas/documents.py
"""Document extraction Pydantic models per Data Models spec section 1.1 and 1.2."""

from typing import Any

from pydantic import BaseModel, Field


class LineItem(BaseModel):
    """A single line item within an invoice or packing list.

    `unit_price` is present in invoices, absent in packing lists.
    `net_weight` is present in packing lists, absent in invoices.
    """

    description: str | None = None
    quantity: int | None = None
    unit_price: float | None = None
    net_weight: float | None = None


class BoLFields(BaseModel):
    """Structured fields extracted from a Bill of Lading."""

    bill_of_lading_number: str | None = None
    shipper: str | None = None
    consignee: str | None = None
    vessel_name: str | None = None
    port_of_loading: str | None = None
    port_of_discharge: str | None = None
    container_numbers: list[str] | None = None
    description_of_goods: str | None = None
    gross_weight: float | None = None
    incoterm: str | None = None


class InvoiceFields(BaseModel):
    """Structured fields extracted from a Commercial Invoice."""

    invoice_number: str | None = None
    seller: str | None = None
    buyer: str | None = None
    invoice_date: str | None = None
    line_items: list[LineItem] | None = None
    total_value: float | None = None
    currency: str | None = None
    incoterm: str | None = None


class PackingListFields(BaseModel):
    """Structured fields extracted from a Packing List."""

    total_packages: int | None = None
    total_weight: float | None = None
    container_numbers: list[str] | None = None
    line_items: list[LineItem] | None = None


class ExtractionConfidence(BaseModel):
    """Per-field extraction confidence emitted by Gemini alongside the value.

    `rationale` is populated only when `confidence < 0.7` per Data Models
    section 1.2 confidence bands.
    """

    field: str
    value: Any
    confidence: float = Field(ge=0.0, le=1.0)
    rationale: str | None = None


class ExtractedDocument(BaseModel):
    """An extracted document carrying both structured fields and per-field confidences."""

    fields: BoLFields | InvoiceFields | PackingListFields
    confidences: dict[str, ExtractionConfidence]


class BolExtractionResponse(BaseModel):
    """Structured extraction response for BoL (Gemini `response_schema`)."""

    fields: BoLFields
    confidences: dict[str, ExtractionConfidence]


class InvoiceExtractionResponse(BaseModel):
    """Structured extraction response for invoice."""

    fields: InvoiceFields
    confidences: dict[str, ExtractionConfidence]


class PackingListExtractionResponse(BaseModel):
    """Structured extraction response for packing list."""

    fields: PackingListFields
    confidences: dict[str, ExtractionConfidence]
