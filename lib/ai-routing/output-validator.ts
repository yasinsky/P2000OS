import type {
  NormalizedAiTaskRequest,
  TaskValidationConfig,
  ValidationCheckResult,
} from "./contracts";
import type { ModelInvocationResult } from "../ai-providers/adapter";

export type CustomValidator = (output: unknown) => {
  passed: boolean;
  message?: string;
  warning?: boolean;
};

export interface OutputValidationResult {
  passed: boolean;
  output?: unknown;
  checks: ValidationCheckResult[];
  failureType?:
    | "timeout"
    | "rate_limit"
    | "temporary_provider_failure"
    | "subrequest_limit"
    | "authentication_failure"
    | "request_rejected"
    | "refusal"
    | "invalid_provider_response"
    | "invalid_json"
    | "schema_validation"
    | "incomplete_output"
    | "module_validation";
  responseCategory?: string;
  validationCategory?: string;
}

export function normalizeProviderFailure(result: ModelInvocationResult) {
  if (result.status === "timeout" || result.errorCode === "PROVIDER_TIMEOUT") {
    return { failureType: "timeout" as const, responseCategory: "transient_timeout" };
  }
  // The Worker ran out of outbound calls for this invocation. Every later call fails the same
  // way whichever provider it goes to, so this is not a provider fault and retrying is futile.
  if (/too many subrequests/i.test(result.errorMessage ?? "")) {
    return { failureType: "subrequest_limit" as const, responseCategory: "worker_subrequest_limit" };
  }
  switch (result.errorCode) {
    case "PROVIDER_RATE_LIMIT":
      return { failureType: "rate_limit" as const, responseCategory: "rate_limit" };
    case "PROVIDER_UNAVAILABLE":
    case "PROVIDER_NETWORK_ERROR":
    case "PROVIDER_INVOCATION_THROWN":
    case "CONCURRENCY_LIMIT_REACHED":
      return {
        failureType: "temporary_provider_failure" as const,
        responseCategory: "temporary_provider_failure",
      };
    case "PROVIDER_AUTH_ERROR":
      return {
        failureType: "authentication_failure" as const,
        responseCategory: "authentication_authorization_failure",
      };
    case "PROVIDER_REQUEST_REJECTED":
      return {
        failureType: "request_rejected" as const,
        responseCategory: "deterministic_request_rejection",
      };
    case "PROVIDER_REFUSAL":
      return { failureType: "refusal" as const, responseCategory: "refusal" };
    case "PROVIDER_RESPONSE_INCOMPLETE":
      return {
        failureType: "incomplete_output" as const,
        responseCategory: "incomplete_token_limited_response",
      };
    default:
      return {
        failureType: "invalid_provider_response" as const,
        responseCategory: "invalid_provider_response",
      };
  }
}

function valueLength(value: unknown) {
  if (typeof value === "string") return value.length;
  try {
    return JSON.stringify(value).length;
  } catch {
    return 0;
  }
}

function matchesType(value: unknown, expected: string | string[]): boolean {
  // JSON Schema allows a list of types ("string" or "null" for a nullable field).
  if (Array.isArray(expected)) return expected.some((type) => matchesType(value, type));
  if (expected === "array") return Array.isArray(value);
  if (expected === "null") return value === null;
  if (expected === "integer") return Number.isInteger(value);
  if (expected === "number") return typeof value === "number" && Number.isFinite(value);
  if (expected === "object") return typeof value === "object" && value !== null && !Array.isArray(value);
  return typeof value === expected;
}

function validateJsonSchema(
  value: unknown,
  schema: unknown,
  path = "$",
): string[] {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return [];
  const definition = schema as {
    type?: string | string[];
    required?: string[];
    properties?: Record<string, unknown>;
    items?: unknown;
    enum?: unknown[];
    const?: unknown;
    anyOf?: unknown[];
    oneOf?: unknown[];
    additionalProperties?: boolean;
    minLength?: number;
    maxLength?: number;
    minItems?: number;
    maxItems?: number;
    minimum?: number;
    maximum?: number;
  };
  const errors: string[] = [];
  if (definition.anyOf?.length) {
    const matches = definition.anyOf.filter(
      (variant) => validateJsonSchema(value, variant, path).length === 0,
    );
    if (!matches.length) {
      errors.push(`${path} does not match any allowed shape`);
    }
  }
  if (definition.oneOf?.length) {
    const matches = definition.oneOf.filter(
      (variant) => validateJsonSchema(value, variant, path).length === 0,
    );
    if (matches.length !== 1) {
      errors.push(`${path} must match exactly one allowed shape`);
    }
  }
  if (definition.type && !matchesType(value, definition.type)) {
    return [`${path} must be ${Array.isArray(definition.type) ? definition.type.join(" or ") : definition.type}`];
  }
  if ("const" in definition && !Object.is(definition.const, value)) {
    errors.push(`${path} is not the required value`);
  }
  if (definition.enum && !definition.enum.some((allowed) => Object.is(allowed, value))) {
    errors.push(`${path} is not an allowed value`);
  }
  if (typeof value === "string") {
    if (definition.minLength != null && value.length < definition.minLength) {
      errors.push(`${path} is shorter than ${definition.minLength}`);
    }
    if (definition.maxLength != null && value.length > definition.maxLength) {
      errors.push(`${path} is longer than ${definition.maxLength}`);
    }
  }
  if (typeof value === "number") {
    if (definition.minimum != null && value < definition.minimum) {
      errors.push(`${path} is less than ${definition.minimum}`);
    }
    if (definition.maximum != null && value > definition.maximum) {
      errors.push(`${path} is greater than ${definition.maximum}`);
    }
  }
  if (Array.isArray(value)) {
    if (definition.minItems != null && value.length < definition.minItems) {
      errors.push(`${path} has fewer than ${definition.minItems} items`);
    }
    if (definition.maxItems != null && value.length > definition.maxItems) {
      errors.push(`${path} has more than ${definition.maxItems} items`);
    }
    if (definition.items) {
      value.forEach((item, index) => {
        errors.push(...validateJsonSchema(item, definition.items, `${path}[${index}]`));
      });
    }
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const object = value as Record<string, unknown>;
    for (const required of definition.required ?? []) {
      if (!(required in object)) errors.push(`${path}.${required} is required`);
    }
    for (const [key, propertySchema] of Object.entries(definition.properties ?? {})) {
      if (key in object) {
        errors.push(...validateJsonSchema(object[key], propertySchema, `${path}.${key}`));
      }
    }
    if (definition.additionalProperties === false) {
      const allowed = new Set(Object.keys(definition.properties ?? {}));
      for (const key of Object.keys(object)) {
        if (!allowed.has(key)) errors.push(`${path}.${key} is not allowed`);
      }
    }
  }
  return errors;
}

function parseOutput(
  result: ModelInvocationResult,
  outputFormat: NormalizedAiTaskRequest["outputFormat"],
) {
  if (result.parsedOutput !== undefined) return { output: result.parsedOutput };
  if (outputFormat === "text") return { output: result.rawOutput };
  if (typeof result.rawOutput !== "string") return { output: result.rawOutput };
  try {
    return { output: JSON.parse(result.rawOutput) };
  } catch {
    return { error: "Output was not valid JSON" };
  }
}

export function shouldUseSemanticValidation(
  task: NormalizedAiTaskRequest,
  cumulativeCostUsd: number,
) {
  const config = task.validation.semanticValidation;
  if (!config?.enabled) return false;
  if (task.qualityTier !== "high" && task.qualityTier !== "critical") return false;
  const allowance = config.maxAdditionalCostUsd ?? 0;
  return allowance > 0 && cumulativeCostUsd + allowance <= task.maxCostUsd;
}

export function validateOutput(
  result: ModelInvocationResult,
  task: NormalizedAiTaskRequest,
  customValidators: Map<string, CustomValidator> = new Map(),
): OutputValidationResult {
  const checks: ValidationCheckResult[] = [];
  if (result.status !== "success") {
    const normalized = normalizeProviderFailure(result);
    checks.push({
      check: "provider_status",
      passed: false,
      message: "The provider did not return a successful response",
      severity: "error",
    });
    return {
      passed: false,
      checks,
      failureType: normalized.failureType,
      responseCategory: normalized.responseCategory,
      validationCategory: "provider_status",
    };
  }
  checks.push({ check: "provider_status", passed: true });

  const parsed = parseOutput(result, task.outputFormat);
  if ("error" in parsed) {
    checks.push({
      check: "parse",
      passed: false,
      message: parsed.error,
      severity: "error",
    });
    return {
      passed: false,
      checks,
      failureType: "invalid_json",
      responseCategory: "success",
      validationCategory: "invalid_json",
    };
  }
  checks.push({ check: "parse", passed: true });
  const output = parsed.output;
  const validation: TaskValidationConfig = task.validation;

  if (validation.requireNonEmpty ?? true) {
    const nonEmpty =
      output != null &&
      !(typeof output === "string" && output.trim() === "") &&
      !(Array.isArray(output) && output.length === 0);
    checks.push({
      check: "non_empty",
      passed: nonEmpty,
      message: nonEmpty ? undefined : "Output was empty",
      severity: nonEmpty ? undefined : "error",
    });
    if (!nonEmpty) {
      return {
        passed: false,
        output,
        checks,
        failureType: "incomplete_output",
        responseCategory: "success",
        validationCategory: "incomplete_output",
      };
    }
  }

  if (validation.schema) {
    const errors = validateJsonSchema(output, validation.schema);
    checks.push({
      check: "schema",
      passed: errors.length === 0,
      message: errors.length ? errors.slice(0, 10).join("; ") : undefined,
      severity: errors.length ? "error" : undefined,
    });
    if (errors.length) {
      return {
        passed: false,
        output,
        checks,
        failureType: "schema_validation",
        responseCategory: "success",
        validationCategory: "schema_failure",
      };
    }
  }

  if (validation.requiredFields?.length) {
    const object =
      typeof output === "object" && output !== null && !Array.isArray(output)
        ? (output as Record<string, unknown>)
        : {};
    const missing = validation.requiredFields.filter((field) => !(field in object));
    checks.push({
      check: "required_fields",
      passed: missing.length === 0,
      message: missing.length ? `Missing required fields: ${missing.join(", ")}` : undefined,
      severity: missing.length ? "error" : undefined,
    });
    if (missing.length) {
      return {
        passed: false,
        output,
        checks,
        failureType: "schema_validation",
        responseCategory: "success",
        validationCategory: "schema_failure",
      };
    }
  }

  const length = valueLength(output);
  if (validation.minimumLength != null) {
    const passed = length >= validation.minimumLength;
    checks.push({
      check: "minimum_length",
      passed,
      message: passed ? undefined : `Output length ${length} is below ${validation.minimumLength}`,
      severity: passed ? undefined : "error",
    });
    if (!passed) {
      return {
        passed: false,
        output,
        checks,
        failureType: "incomplete_output",
        responseCategory: "success",
        validationCategory: "incomplete_output",
      };
    }
  }
  if (validation.maximumLength != null) {
    const passed = length <= validation.maximumLength;
    checks.push({
      check: "maximum_length",
      passed,
      message: passed ? undefined : `Output length ${length} exceeds ${validation.maximumLength}`,
      severity: passed ? undefined : "error",
    });
    if (!passed) {
      return {
        passed: false,
        output,
        checks,
        failureType: "module_validation",
        responseCategory: "success",
        validationCategory: "deterministic_module_validation",
      };
    }
  }

  if (validation.allowedValues?.length) {
    const passed =
      typeof output === "string" && validation.allowedValues.includes(output);
    checks.push({
      check: "allowed_values",
      passed,
      message: passed ? undefined : "Output is not one of the allowed values",
      severity: passed ? undefined : "error",
    });
    if (!passed) {
      return {
        passed: false,
        output,
        checks,
        failureType: "module_validation",
        responseCategory: "success",
        validationCategory: "deterministic_module_validation",
      };
    }
  }

  if (validation.citationRequirement === "required") {
    const serialized = typeof output === "string" ? output : JSON.stringify(output);
    const passed = /https?:\/\/|(?:^|\s)\[[0-9]+\]/.test(serialized);
    checks.push({
      check: "citations",
      passed,
      message: passed ? undefined : "Required citation markers were not found",
      severity: passed ? undefined : "error",
    });
    if (!passed) {
      return {
        passed: false,
        output,
        checks,
        failureType: "module_validation",
        responseCategory: "success",
        validationCategory: "deterministic_module_validation",
      };
    }
  }

  if (validation.customValidator || validation.customValidatorId) {
    const validator =
      validation.customValidator ??
      (validation.customValidatorId
        ? customValidators.get(validation.customValidatorId)
        : undefined);
    const validatorName = validation.customValidatorId ?? "inline";
    if (!validator) {
      checks.push({
        check: "custom_validator",
        passed: false,
        message: `Custom validator is not registered: ${validatorName}`,
        severity: "error",
      });
      return {
        passed: false,
        output,
        checks,
        failureType: "module_validation",
        responseCategory: "success",
        validationCategory: "deterministic_module_validation",
      };
    }
    const custom = validator(output);
    checks.push({
      check: `custom:${validatorName}`,
      passed: custom.passed,
      message: custom.message,
      severity: custom.passed ? (custom.warning ? "warning" : undefined) : "error",
    });
    if (!custom.passed) {
      return {
        passed: false,
        output,
        checks,
        failureType: "module_validation",
        responseCategory: "success",
        validationCategory: "deterministic_module_validation",
      };
    }
  }

  return {
    passed: true,
    output,
    checks,
    responseCategory: "success",
    validationCategory: "passed",
  };
}
