type BrandMarkProps = {
  size?: number;
  className?: string;
};

/** Símbolo oficial (Escudo do nível, desde 11/12/2026). O nome fica em tipo ao lado. */
export function BrandMark({ size = 32, className }: BrandMarkProps) {
  return (
    <img
      src="/brand/escudo.svg"
      alt=""
      width={size}
      height={size}
      className={className ?? "h-8 w-8 shrink-0 object-contain"}
      aria-hidden
    />
  );
}
