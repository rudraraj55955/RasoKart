import { Card, CardContent, CardHeader, CardTitle } from "./card";
import { cn } from "@/lib/utils";
import { ReactNode } from "react";
import { Link } from "wouter";
import { ChevronRight } from "lucide-react";

interface StatCardProps {
  title: string;
  value: string | number;
  icon?: ReactNode;
  description?: string;
  className?: string;
  href?: string;
  onClick?: () => void;
  active?: boolean;
}

export function StatCard({ title, value, icon, description, className, href, onClick, active }: StatCardProps) {
  const isInteractive = Boolean(href || onClick);

  const card = (
    <Card
      className={cn(
        "overflow-hidden relative group transition-all duration-200",
        isInteractive &&
          "cursor-pointer hover:border-primary/60 hover:bg-card/90 hover:shadow-md hover:shadow-primary/10 active:scale-[0.99]",
        active && "ring-2 ring-primary/60 border-primary/70",
        className,
      )}
    >
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground group-hover:text-foreground transition-colors">
          {title}
        </CardTitle>
        <div className="flex items-center gap-1.5 text-muted-foreground">
          {icon}
          {isInteractive && (
            <ChevronRight className="w-3.5 h-3.5 opacity-45 transition-all group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:text-primary" />
          )}
        </div>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold tabular-nums">{value}</div>
        {description && (
          <p className="text-xs text-muted-foreground mt-1">
            {description}
          </p>
        )}
      </CardContent>
      <div className="absolute inset-0 bg-gradient-to-tr from-primary/8 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none" />
    </Card>
  );

  if (href) {
    return (
      <Link href={href} className="block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-xl">
        {card}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-xl"
      >
        {card}
      </button>
    );
  }
  return card;
}
