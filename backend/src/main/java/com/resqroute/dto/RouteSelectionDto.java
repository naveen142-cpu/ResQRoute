package com.resqroute.dto;

import java.util.List;
import java.util.Map;

public class RouteSelectionDto {
    private Integer routeIndex;
    private String routeLabel;
    private String routeLeg;
    private Map<String, Object> selectedRoute;
    private List<Map<String, Object>> allRoutes;
    private Double estimatedDistanceKm;
    private Integer estimatedEtaMinutes;

    public Integer getRouteIndex() { return routeIndex; }
    public void setRouteIndex(Integer routeIndex) { this.routeIndex = routeIndex; }
    public String getRouteLabel() { return routeLabel; }
    public void setRouteLabel(String routeLabel) { this.routeLabel = routeLabel; }
    public String getRouteLeg() { return routeLeg; }
    public void setRouteLeg(String routeLeg) { this.routeLeg = routeLeg; }
    public Map<String, Object> getSelectedRoute() { return selectedRoute; }
    public void setSelectedRoute(Map<String, Object> selectedRoute) { this.selectedRoute = selectedRoute; }
    public List<Map<String, Object>> getAllRoutes() { return allRoutes; }
    public void setAllRoutes(List<Map<String, Object>> allRoutes) { this.allRoutes = allRoutes; }
    public Double getEstimatedDistanceKm() { return estimatedDistanceKm; }
    public void setEstimatedDistanceKm(Double estimatedDistanceKm) { this.estimatedDistanceKm = estimatedDistanceKm; }
    public Integer getEstimatedEtaMinutes() { return estimatedEtaMinutes; }
    public void setEstimatedEtaMinutes(Integer estimatedEtaMinutes) { this.estimatedEtaMinutes = estimatedEtaMinutes; }
}
