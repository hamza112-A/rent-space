from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    database_url: str
    groq_api_key: str
    groq_api_base: str = "https://api.groq.com/openai/v1"
    groq_model: str = "openai/gpt-oss-20b"
    # Used once, as a retry, only if the primary model exhausts
    # MAX_TOOL_ROUNDS without producing a final answer.
    groq_fallback_model: str = "openai/gpt-oss-120b"

    cors_origins: str = "http://localhost:8080"
    port: int = 8000

    rate_limit_max_requests: int = 20
    rate_limit_window_seconds: int = 300

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


settings = Settings()
